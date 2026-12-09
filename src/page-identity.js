const scenes = {
  dashboard: ['workspace-photo', 'overview'],
  inbox: ['routing-scene', 'conversation'],
  leads: ['routing-scene', 'followup'],
  reports: ['insights-scene', 'insights'],
  team: ['team-scene', 'people'],
  roles: ['workspace-scene', 'access'],
  departments: ['team-scene', 'departments'],
  flow: ['routing-scene', 'routing'],
  categories: ['workspace-scene', 'classification'],
  'quick-replies': ['routing-scene', 'conversation'],
  automation: ['routing-scene', 'automation'],
  whatsapp: ['routing-scene', 'channel'],
  settings: ['workspace-scene', 'preferences'],
  audit: ['workspace-scene', 'history'],
};

/** Decorative art never represents connectivity, load, approval or delivery. */
export function renderSectionArt(page) {
  const scene = scenes[page];
  if (!scene) return '';
  const [asset, motion] = scene;
  return `<span class="section-art section-art-${motion}${page === 'dashboard' ? ' section-art-photo' : ''}" data-section-art="${page}" aria-hidden="true">
    <span class="section-art-orbit"></span><span class="section-art-line"></span>
    <img src="/brand/scenes/${asset}-v3.webp" alt="" width="160" height="120" decoding="async">
  </span>`;
}

/** Live state refreshes must not replay page entrances while somebody works. */
export function createPageMotion() {
  let previous;
  return {
    shouldEnter(page, reducedMotion = false) {
      const changed = page !== previous;
      previous = page;
      return changed && !reducedMotion;
    },
    reset() { previous = undefined; },
  };
}
