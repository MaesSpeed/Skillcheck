const DEFAULT_GRAB =
  '.sheet-grab, .live-leave-sheet__handle, .level-modal-grab, .modal-header, .account-sheet__head';

const DEFAULT_SCROLL =
  '.modal-body, .account-sheet__body, .name-sheet-sheet__body, .remote-game-sheet__main';

/**
 * @param {HTMLElement | null} sheetEl
 * @param {() => void} onClose
 * @param {{
 *   scrimEl?: HTMLElement | null,
 *   grabSelector?: string,
 *   scrollSelector?: string | null,
 *   canDismiss?: () => boolean,
 *   threshold?: number,
 *   velocityThreshold?: number,
 * }} [options]
 * @returns {() => void}
 */
export function attachSwipeDismiss(sheetEl, onClose, options = {}) {
  if (!sheetEl) return () => {};

  sheetEl._swipeDismissCleanup?.();

  const grabSelector = options.grabSelector || DEFAULT_GRAB;
  const canDismiss = options.canDismiss || (() => true);
  const dismissThreshold = options.threshold ?? 0.25;
  const velocityThreshold = options.velocityThreshold ?? 0.5;

  sheetEl.dataset.swipeDismissSheet = '1';

  let tracking = false;
  let dragStarted = false;
  let startY = 0;
  let lastY = 0;
  let lastT = 0;
  let dismissVelocity = 0;
  let pointerId = null;
  let scrimBaseAlpha = 0.52;
  const velocityStaleMs = options.velocityStaleMs ?? 120;

  function findScrollEl() {
    if (options.scrollSelector === null) return null;
    if (typeof options.scrollSelector === 'string') {
      return sheetEl.querySelector(options.scrollSelector);
    }
    if (options.scrollSelector) return options.scrollSelector;
    for (const sel of DEFAULT_SCROLL.split(', ')) {
      const el = sheetEl.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function resolveScrim() {
    if (options.scrimEl) return options.scrimEl;
    const parent = sheetEl.parentElement;
    if (!parent) return null;
    if (parent.matches('.live-leave-scrim, .account-sheet-scrim')) return parent;
    if (
      parent.matches(
        '.modal-overlay, .remote-sheet-overlay, .name-sheet-overlay, .account-sheet-overlay',
      )
    ) {
      return parent.classList.contains('account-sheet-overlay')
        ? parent.querySelector('.account-sheet-scrim')
        : parent;
    }
    return parent.querySelector('.live-leave-scrim, .account-sheet-scrim');
  }

  function readScrimAlpha(scrim) {
    if (!scrim) return 0.52;
    const bg = getComputedStyle(scrim).backgroundColor;
    const m = bg.match(/rgba?\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/);
    if (m) return parseFloat(m[1]);
    return 0.52;
  }

  function applyDragOffset(y) {
    const offset = Math.max(0, y);
    sheetEl.style.animation = 'none';
    sheetEl.style.transform = offset > 0 ? `translateY(${offset}px)` : '';
    sheetEl.style.transition = dragStarted && tracking ? 'none' : '';

    const scrim = resolveScrim();
    if (!scrim) return;
    if (scrim.classList.contains('live-leave-scrim') || scrim.classList.contains('account-sheet-scrim')) {
      const h = sheetEl.offsetHeight || window.innerHeight * 0.4;
      scrim.style.opacity = String(Math.max(0, 1 - offset / h));
      return;
    }
    const h = sheetEl.offsetHeight || window.innerHeight * 0.4;
    const factor = Math.max(0, 1 - offset / h);
    scrim.style.background = `rgba(5, 8, 14, ${scrimBaseAlpha * factor})`;
  }

  function resetDragStyles(animate) {
    sheetEl.style.transition = animate
      ? 'transform 0.35s cubic-bezier(0.32, 0.72, 0, 1)'
      : '';
    sheetEl.style.transform = '';
    const scrim = resolveScrim();
    if (scrim) {
      scrim.style.transition = animate ? 'opacity 0.35s cubic-bezier(0.32, 0.72, 0, 1), background 0.35s ease' : '';
      scrim.style.opacity = '';
      if (!scrim.classList.contains('account-sheet-scrim') && !scrim.classList.contains('live-leave-scrim')) {
        scrim.style.background = '';
      }
    }
    if (animate) {
      const done = () => {
        sheetEl.style.transition = '';
        if (scrim) scrim.style.transition = '';
        sheetEl.removeEventListener('transitionend', done);
      };
      sheetEl.addEventListener('transitionend', done);
    }
  }

  function onPointerDown(e) {
    if (!canDismiss() || e.button !== 0) return;
    if (!sheetEl.contains(e.target)) return;

    const grab = e.target.closest(grabSelector);
    const scrollEl = findScrollEl();
    const fromGrab = Boolean(grab);

    if (!fromGrab && scrollEl && scrollEl.scrollTop > 0) return;

    scrimBaseAlpha = readScrimAlpha(resolveScrim());
    tracking = true;
    dragStarted = fromGrab;
    pointerId = e.pointerId;
    startY = e.clientY;
    lastY = startY;
    lastT = e.timeStamp;
    dismissVelocity = 0;

    try {
      sheetEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    e.stopPropagation();
  }

  function onPointerMove(e) {
    if (!tracking || e.pointerId !== pointerId) return;
    if (!canDismiss()) {
      tracking = false;
      dragStarted = false;
      resetDragStyles(false);
      return;
    }

    const dy = e.clientY - startY;
    if (!dragStarted) {
      if (dy < 0) {
        tracking = false;
        return;
      }
      if (dy < 6) return;
      dragStarted = true;
    }

    if (dy <= 0) {
      applyDragOffset(0);
      return;
    }

    e.preventDefault();
    const stepDy = e.clientY - lastY;
    const stepDt = Math.max(1, e.timeStamp - lastT);
    if (stepDy > 0) {
      dismissVelocity = stepDy / stepDt;
    }
    lastY = e.clientY;
    lastT = e.timeStamp;
    applyDragOffset(dy);
  }

  function finishPointer(e) {
    if (!tracking || e.pointerId !== pointerId) return;
    tracking = false;
    try {
      sheetEl.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }

    const dy = Math.max(0, e.clientY - startY);
    const velocity =
      dismissVelocity > 0 && e.timeStamp - lastT <= velocityStaleMs ? dismissVelocity : 0;
    const h = sheetEl.offsetHeight || window.innerHeight * 0.5;
    const shouldClose =
      dragStarted && canDismiss() && (dy > h * dismissThreshold || velocity > velocityThreshold);

    if (shouldClose) {
      sheetEl.style.transition = 'transform 0.22s ease-out';
      sheetEl.style.transform = `translateY(${h + 24}px)`;
      const scrim = resolveScrim();
      if (scrim) {
        scrim.style.transition = 'opacity 0.22s ease-out, background 0.22s ease-out';
        if (scrim.classList.contains('live-leave-scrim') || scrim.classList.contains('account-sheet-scrim')) {
          scrim.style.opacity = '0';
        } else {
          scrim.style.background = 'rgba(5, 8, 14, 0)';
        }
      }
      let closed = false;
      const done = () => {
        if (closed) return;
        closed = true;
        sheetEl.removeEventListener('transitionend', done);
        onClose();
      };
      sheetEl.addEventListener('transitionend', done);
      setTimeout(done, 280);
    } else {
      resetDragStyles(true);
    }
    dragStarted = false;
    pointerId = null;
  }

  sheetEl.querySelectorAll(grabSelector).forEach((el) => {
    el.style.touchAction = 'none';
  });
  sheetEl.querySelectorAll('.live-leave-sheet__handle').forEach((el) => {
    el.style.touchAction = 'none';
  });

  sheetEl.addEventListener('pointerdown', onPointerDown);
  sheetEl.addEventListener('pointermove', onPointerMove);
  sheetEl.addEventListener('pointerup', finishPointer);
  sheetEl.addEventListener('pointercancel', finishPointer);

  const cleanup = () => {
    sheetEl.removeEventListener('pointerdown', onPointerDown);
    sheetEl.removeEventListener('pointermove', onPointerMove);
    sheetEl.removeEventListener('pointerup', finishPointer);
    sheetEl.removeEventListener('pointercancel', finishPointer);
    delete sheetEl.dataset.swipeDismissSheet;
    resetDragStyles(false);
    sheetEl._swipeDismissCleanup = null;
  };
  sheetEl._swipeDismissCleanup = cleanup;
  return cleanup;
}