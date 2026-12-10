const transient = new Set(['reply', 'lead', 'login', 'password-reset', 'testClassification', 'testIntake', 'draftMessage']);
export const tracksEdits = form => Boolean(form?.dataset.form) && !transient.has(form.dataset.form);

export function formFingerprint(entries) {
  return JSON.stringify(Array.from(entries, ([name, value]) => [name, typeof value === 'string' ? value
    : { name: value.name, size: value.size, type: value.type, lastModified: value.name || value.size ? value.lastModified : 0 }]));
}

/** Baselines stay attached to DOM form objects and are never persisted. */
export function createFormEdits(read = form => new FormData(form)) {
  const baselines = new WeakMap();
  return {
    watch(form) { if (!baselines.has(form)) baselines.set(form, formFingerprint(read(form))); },
    changed(form) { return baselines.has(form) && baselines.get(form) !== formFingerprint(read(form)); },
    saved(form) { baselines.set(form, formFingerprint(read(form))); },
  };
}
