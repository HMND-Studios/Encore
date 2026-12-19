const names = {
  pauseOverlay: 'Paused',
  resultsOverlay: 'Results',
  challengeOverlay: 'Beat my score',
  ticketOverlay: 'Concert ticket',
  settingsOverlay: 'Settings and controls',
  automixGuideOverlay: 'Crossfade guide',
  loadingOverlay: 'Loading',
};

// Gameplay and menus share a document. Keep focus on the top dialog even
// while a nested panel opens, closes or is replaced by a loading screen.
export function installDialogs(root) {
  const modals = Object.keys(names).map(id => root.querySelector('#' + id));
  const hub = root.querySelector('#mainMenuOverlay');
  const hud = document.querySelector('#hudMount');
  const previous = new Map();
  let active;
  function sync() {
    const next = modals.filter(m => !m.classList.contains('hidden')).at(-1);
    if (next === active) return;
    const former = active;
    active = next;
    const focused = document.activeElement;
    for (const modal of modals) modal.inert = modal !== active;
    hub.inert = !!active;
    if (hud) hud.inert = !!active;
    const restore = previous.get(former);
    if (former?.classList.contains('hidden')) previous.delete(former);
    if (restore?.offsetWidth && !restore.closest('[inert]')) {
      restore.focus({ preventScroll: true });
    } else if (active) {
      previous.set(active, focused);
      const focus = active.querySelector('[data-dialog-focus]') ||
        [...active.querySelectorAll('button:not([disabled])')].find(b => b.offsetWidth);
      (focus || active).focus({ preventScroll: true });
    }
  }

  const observer = new MutationObserver(sync);
  for (const modal of modals) {
    modal.tabIndex = -1;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', names[modal.id]);
    observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
    modal.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      const controls = [...modal.querySelectorAll('button,input,select,a[href]')].filter(b => b.offsetWidth && !b.disabled && b.tabIndex >= 0);
      const end = e.shiftKey ? controls.at(0) : controls.at(-1);
      if (e.target === end || !controls.length) {
        e.preventDefault();
        (e.shiftKey ? controls.at(-1) : controls.at(0))?.focus();
      }
    });
  }
}
