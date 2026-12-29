// Only track light on the current control. Leave capture, scrolling and clicks
// to the browser and card gestures to app.js.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let press;
  function illuminate(event) {
    const {button, rect} = press;
    button.style.setProperty('--light-x', (event.clientX - rect.left) + 'px');
    button.style.setProperty('--light-y', (event.clientY - rect.top) + 'px');
  }
  function release(event) {
    if (!press || (event.pointerId != null && press.id !== event.pointerId)) return;
    press.button.classList.remove('lit');
    press = null;
  }
  document.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || reduced.matches) return;
    const button = event.target.closest('button.glass:enabled, a.glass');
    if (!button) return;
    press?.button.classList.remove('lit');
    press = {button, id: event.pointerId, rect: button.getBoundingClientRect()};
    illuminate(event);
    button.classList.add('lit');
  }, {passive: true});
  document.addEventListener('pointermove', event => {
    if (press?.id === event.pointerId) illuminate(event);
  }, {passive: true});
  for (const type of ['pointerup', 'pointercancel', 'blur', 'pagehide']) {
    window.addEventListener(type, release);
  }
})();
