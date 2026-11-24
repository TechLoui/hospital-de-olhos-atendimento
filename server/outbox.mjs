import { createHash, randomUUID } from 'node:crypto';
import { WhatsAppSendError } from './whatsapp.mjs';

const deliveryRank = {
  sent: 1, failed: 2, delivered: 3, read: 4, played: 5, deleted: 6,
};
const documentId = /^[A-Za-z0-9_-]{1,128}$/;
const iso = (milliseconds) => new Date(milliseconds).toISOString();
const suppressed = Symbol('suppressed');

function removeLease(data) {
  const next = { ...data };
  delete next.leaseUntil;
  delete next.leaseToken;
  return next;
}

/** Poll and lease durable send jobs. A lease expiry or an inconclusive result remains
 * unknown until a Meta webhook reconciles the message. Only explicit rejections may retry. */
export function createOutbox(db, client, {
  intervalMs = 1_000,
  idleIntervalMs = 15_000,
  leaseMs = 45_000,
  batchSize = 8,
  maxAttempts = 4,
  now = Date.now,
  onError = () => console.error('Falha ao processar a fila de envio do WhatsApp.'),
} = {}) {
  const meta = db.doc('hospitalOperations/main');
  const jobs = meta.collection('whatsappOutbox');
  const owners = meta.collection('whatsappThreadOwners');
  let generation;
  let timer;
  let inFlight;
  let ticking = false;
  let wakeRequested = false;
  let observedPaused = false;

  function writeDelivery(tx, ref, previous, next, metadata) {
    tx.set(ref, next);
    const revision = metadata?.revision;
    if (previous.conversationId && Number.isSafeInteger(revision) &&
        (previous.deliveryStatus ?? previous.status) !== (next.deliveryStatus ?? next.status)) {
      tx.update(meta, { revision: revision + 1 });
    }
  }

  async function expireLeases() {
    const date = iso(now());
    const expired = await jobs.where('leaseUntil', '<=', date).orderBy('leaseUntil').limit(batchSize).get();
    await Promise.all(expired.docs.map(({ ref }) => db.runTransaction(async (tx) => {
      const metadata = (await tx.get(meta)).data();
      const job = (await tx.get(ref)).data();
      if (job?.status !== 'sending' || !job.leaseUntil || job.leaseUntil > date) return;
      writeDelivery(tx, ref, job, {
        ...removeLease(job),
        status: 'unknown',
        updatedAt: date,
      }, metadata);
    })));
    return expired.docs.length > 0;
  }

  async function claim(ref) {
    return db.runTransaction(async (tx) => {
      const date = iso(now());
      const metadata = (await tx.get(meta)).data();
      const channel = metadata?.whatsappChannel;
      if (!metadata || (channel && channel.mode !== 'active')) {
        observedPaused = Boolean(channel && channel.mode !== 'active');
        return null;
      }
      const job = (await tx.get(ref)).data();
      if (job?.status !== 'pending' || typeof job.nextAttemptAt !== 'string' || job.nextAttemptAt > date) return null;
      let blocked;
      if (channel?.generation && job.channelGeneration !== channel.generation) {
        blocked = { status: 'cancelled', reason: 'channel_changed' };
      } else {
        const recipient = job.phone || job.to;
        const owner = typeof recipient === 'string' && recipient
          ? (await tx.get(owners.doc(createHash('sha256').update(recipient).digest('hex')))).data() : null;
        if (owner?.owned === false) blocked = { status: 'owner_blocked', reason: 'not_thread_owner', code: 131070 };
      }
      if (blocked) {
        const next = removeLease(job);
        delete next.nextAttemptAt;
        next.status = blocked.status;
        next.updatedAt = date;
        next.lastError = { code: blocked.code ?? null, httpStatus: null, reason: blocked.reason };
        writeDelivery(tx, ref, job, next, metadata);
        return suppressed;
      }
      const next = { ...job };
      delete next.nextAttemptAt;
      next.status = 'sending';
      next.attempts = (job.attempts ?? 0) + 1;
      next.leaseToken = randomUUID();
      next.leaseUntil = iso(Date.parse(date) + leaseMs);
      next.updatedAt = date;
      tx.set(ref, next);
      return next;
    });
  }

  async function settle(ref, claimed, result) {
    return db.runTransaction(async (tx) => {
      const metadata = (await tx.get(meta)).data();
      const job = (await tx.get(ref)).data();
      if (job?.status !== 'sending' || job.leaseToken !== claimed.leaseToken) return;
      const next = removeLease(job);
      next.updatedAt = iso(now());
      if (result.id) {
        next.status = 'accepted';
        next.metaMessageId = result.id;
        next.metaAcceptance = result.status;
        delete next.lastError;
      } else {
        const ownerBlocked = result.code === 131070;
        next.status = ownerBlocked ? 'owner_blocked' : result.outcome === 'rejected' ? 'failed' : 'unknown';
        next.lastError = { code: result.code ?? null, httpStatus: result.httpStatus ?? null };
        if (ownerBlocked) next.lastError.reason = 'not_thread_owner';
        if (!ownerBlocked && result.outcome === 'rejected' && result.retryable && job.attempts < maxAttempts) {
          next.status = 'pending';
          next.nextAttemptAt = iso(now() + Math.min(60_000, 5_000 * 2 ** (job.attempts - 1)));
        }
      }
      writeDelivery(tx, ref, job, next, metadata);
    });
  }

  async function dispatch(ref) {
    const job = await claim(ref);
    if (!job) return false;
    if (job === suppressed) return true;
    let result;
    try {
      const options = { callbackData: ref.id };
      if (job.kind === 'menu') {
        result = await client.sendMenu(job.to, { body: job.body, options: job.options }, options);
      } else if (job.kind === 'text') {
        result = await client.sendText(job.to, job.body, options);
      } else {
        throw new TypeError('Tipo de envio inválido.');
      }
    } catch (error) {
      if (error instanceof WhatsAppSendError) result = error;
      else result = { outcome: error instanceof TypeError ? 'rejected' : 'unknown' };
    }
    await settle(ref, job, result);
    return true;
  }

  async function runBatch() {
    const expired = await expireLeases();
    if (observedPaused) {
      const channel = await db.runTransaction(async (tx) => (await tx.get(meta)).data()?.whatsappChannel, { readOnly: true });
      observedPaused = Boolean(channel && channel.mode !== 'active');
      if (observedPaused) return expired;
    }
    const ready = await jobs.where('nextAttemptAt', '<=', iso(now())).orderBy('nextAttemptAt').limit(batchSize).get();
    const results = await Promise.allSettled(ready.docs.map(({ ref }) => dispatch(ref)));
    const failure = results.find((item) => item.status === 'rejected');
    if (failure) throw failure.reason;
    return expired || results.some((item) => item.status === 'fulfilled' && item.value);
  }

  function runOnce() {
    inFlight ??= runBatch().finally(() => { inFlight = undefined; });
    return inFlight;
  }

  async function tick(currentGeneration) {
    if (generation !== currentGeneration) return;
    if (ticking) {
      wakeRequested = true;
      return;
    }
    ticking = true;
    let delay = idleIntervalMs;
    try {
      do {
        wakeRequested = false;
        const worked = await runOnce();
        delay = worked ? intervalMs : idleIntervalMs;
        // An enqueue during an in-flight query needs a fresh pass. Reusing that
        // query could miss the new job until the next idle poll.
      } while (generation === currentGeneration && wakeRequested);
    } catch (error) {
      onError(error);
    } finally {
      ticking = false;
      if (generation) {
        timer = setTimeout(tick, generation === currentGeneration ? delay : 0, generation);
        timer.unref();
      }
    }
  }

  async function handleStatus(event) {
    if (!event?.id || !event.at || !Object.hasOwn(deliveryRank, event.status)) return false;
    let ref = documentId.test(event.callbackData ?? '') ? jobs.doc(event.callbackData) : null;
    if (!ref) {
      const match = await jobs.where('metaMessageId', '==', event.id).limit(1).get();
      ref = match.docs[0]?.ref;
    }
    if (!ref) return false;
    return db.runTransaction(async (tx) => {
      const metadata = (await tx.get(meta)).data();
      const job = (await tx.get(ref)).data();
      if (!job || !job.attempts || (job.metaMessageId && job.metaMessageId !== event.id)) return false;
      if (event.to && ![event.to, event.phone, event.userId].includes(job.to)) return false;
      if ((deliveryRank[job.deliveryStatus] ?? 0) >= deliveryRank[event.status]) return false;
      const next = removeLease(job);
      delete next.nextAttemptAt;
      const ownerBlocked = event.status === 'failed' && event.errors?.some(error => error.code === 131070);
      next.status = ownerBlocked ? 'owner_blocked' : event.status === 'failed' ? 'failed' : 'accepted';
      next.metaMessageId = event.id;
      next.deliveryStatus = event.status;
      next.deliveryStatusAt = event.at;
      next.updatedAt = iso(now());
      if (event.status === 'failed') next.lastError = {
        code: ownerBlocked ? 131070 : event.errors?.[0]?.code ?? null, httpStatus: null,
        ...(ownerBlocked ? { reason: 'not_thread_owner' } : {}),
      };
      else delete next.lastError;
      writeDelivery(tx, ref, job, next, metadata);
      return true;
    });
  }

  return {
    start() {
      if (generation) return;
      generation = Symbol();
      void tick(generation);
    },
    wake() {
      if (!generation) return;
      wakeRequested = true;
      clearTimeout(timer);
      void tick(generation);
    },
    stop() {
      generation = undefined;
      wakeRequested = false;
      clearTimeout(timer);
      return inFlight;
    },
    runOnce,
    handleStatus,
  };
}
