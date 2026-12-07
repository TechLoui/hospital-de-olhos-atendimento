import { esc, icon } from './ui.js';

/** In-page navigation only: it never changes a form, route or permission. */
export function createSectionNavigation({ reducedMotion = () => false } = {}) {
  let observer;
  let sections = [];
  let navigation;
  function select(id) {
    for (const button of navigation?.querySelectorAll('[data-section-target]') ?? []) {
      if (button.dataset.sectionTarget === id) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    }
  }
  function reset() { observer?.disconnect(); observer = undefined; sections = []; navigation = undefined; }
  return {
    reset,
    mount(root, page) {
      reset();
      const content = root.querySelector('.lente-admin');
      if (!content) return;
      const headings = [...content.querySelectorAll('section.panel > .panel-head h2')];
      if (headings.length < 2) return;
      sections = headings.map((heading, index) => {
        const section = heading.closest('section');
        section.id = `${page}-section-${index + 1}`;
        section.classList.add('page-index-section');
        heading.tabIndex = -1;
        return { section, heading, label: heading.textContent.trim() };
      });
      navigation = document.createElement('nav');
      navigation.className = 'page-section-nav';
      navigation.setAttribute('aria-label', `Seções de ${content.querySelector('h1')?.textContent || 'esta aba'}`);
      navigation.innerHTML = `<span class="page-section-label">${icon('layers', 16)}Nesta aba</span><div>${sections.map(({ section, label }) => `<button type="button" data-action="page-section" data-section-target="${section.id}" aria-controls="${section.id}">${esc(label)}</button>`).join('')}</div>`;
      content.querySelector('.page-head')?.after(navigation);
      select(sections[0].section.id);
      if (typeof IntersectionObserver === 'function') {
        observer = new IntersectionObserver(entries => {
          const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          if (visible[0]) select(visible[0].target.id);
        }, { rootMargin: '-90px 0px -50% 0px', threshold: 0 });
        for (const { section } of sections) observer.observe(section);
      }
    },
    navigate(id) {
      const target = sections.find(({ section }) => section.id === id);
      if (!target) return;
      target.section.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      target.heading.focus({ preventScroll: true });
      select(id);
    },
  };
}
