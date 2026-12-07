/** Reply drafts belong to one signed-in actor and live only in this tab's memory. */
export function createReplyDrafts() {
  let actor;
  const values = new Map();
  const sending = new Set();
  return {
    scope(id) {
      const same = Boolean(id) && actor === id;
      if (!same) { values.clear(); sending.clear(); }
      actor = id;
      return same;
    },
    set(id, text) {
      if (!actor || !id) return;
      if (typeof text === 'string' && text.length) values.set(id, text);
      else values.delete(id);
    },
    get(id) { return values.get(id) ?? ''; },
    hasAny() { return values.size > 0; },
    begin(id) {
      if (!actor || !id || sending.has(id)) return false;
      sending.add(id);
      return true;
    },
    isSending(id) { return sending.has(id); },
    finish(id) { sending.delete(id); },
    sent(id, text) {
      // A message typed while another send was pending must survive that receipt.
      if (values.get(id) === text) values.delete(id);
    },
    retain(ids) {
      const allowed = new Set(ids);
      for (const id of values.keys()) if (!allowed.has(id)) values.delete(id);
    },
    clear() { actor = undefined; values.clear(); sending.clear(); },
  };
}
