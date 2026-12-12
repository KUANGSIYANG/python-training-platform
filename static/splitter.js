/* Shared draggable column splitter for the problem, AI and scratchpad workbenches. */
(() => {
  'use strict';
  function bind({container, handle, current, min = 25, max = 75, onChange, onEnd}) {
    if (!container || !handle) return;
    let dragging = false;
    const clamp = value => Math.max(min, Math.min(max, Number(value)));
    const apply = value => {
      const next = clamp(value);
      onChange(next);
      handle.setAttribute('aria-valuenow', String(Math.round(next)));
      return next;
    };
    const fromPointer = event => {
      const rect = container.getBoundingClientRect();
      if (!rect.width) return;
      apply(((event.clientX - rect.left) / rect.width) * 100);
    };
    const start = event => {
      if (event.button !== 0) return;
      dragging = true;
      handle.setPointerCapture?.(event.pointerId);
      document.body.classList.add('split-dragging');
      handle.focus();
      event.preventDefault();
    };
    const move = event => {
      if (!dragging) return;
      fromPointer(event);
    };
    const finish = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('split-dragging');
      onEnd?.();
    };
    handle.addEventListener('pointerdown', start);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
    handle.addEventListener('keydown', event => {
      const step = event.shiftKey ? 5 : 2;
      if (event.key === 'ArrowLeft') { event.preventDefault(); apply(current() - step); onEnd?.(); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); apply(current() + step); onEnd?.(); }
      else if (event.key === 'Home') { event.preventDefault(); apply(min); onEnd?.(); }
      else if (event.key === 'End') { event.preventDefault(); apply(max); onEnd?.(); }
    });
    handle.setAttribute('aria-valuemin', String(min));
    handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(Math.round(current())));
  }
  window.PyStepSplit = Object.freeze({bind});
})();
