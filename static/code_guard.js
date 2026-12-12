/* Code editors default to printable ASCII; a per-editor toggle allows Chinese. */
(() => {
  'use strict';
  const KEY = 'pystep.code.englishOnly.v1';
  const NON_ASCII = /[^\x09\x0a\x0d\x20-\x7e]/;
  const subscribers = new Set();
  let enabled = true;
  try { enabled = localStorage.getItem(KEY) !== 'false'; } catch (_) { /* default on */ }

  function broadcast() {
    subscribers.forEach(update => update());
  }
  function setEnabled(value, persist = true) {
    enabled = value !== false;
    if (persist) { try { localStorage.setItem(KEY, enabled ? 'true' : 'false'); } catch (_) { /* optional */ } }
    broadcast();
  }
  function attach(input, toggle) {
    if (!input) return;
    const update = () => {
      if (toggle) toggle.checked = enabled;
      input.classList.toggle('english-only-off', !enabled);
    };
    subscribers.add(update);
    update();
    const clean = () => {
      if (!enabled) return;
      const before = input.value;
      const next = before.replace(/[^\x09\x0a\x0d\x20-\x7e]/g, '');
      if (next === before) return;
      const position = input.selectionStart ?? next.length;
      const cleanedPosition = before.slice(0, position).replace(/[^\x09\x0a\x0d\x20-\x7e]/g, '').length;
      input.value = next;
      try { input.setSelectionRange(cleanedPosition, cleanedPosition); } catch (_) { /* detached */ }
      input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    input.addEventListener('beforeinput', event => {
      if (!enabled || !event.data) return;
      if (NON_ASCII.test(event.data)) event.preventDefault();
    });
    input.addEventListener('input', event => { if (event.isTrusted) clean(); });
    input.addEventListener('compositionend', clean);
    if (toggle) {
      toggle.checked = enabled;
      toggle.addEventListener('change', () => {
        setEnabled(toggle.checked);
        input.dispatchEvent(new Event('input', {bubbles: true}));
      });
    }
  }
  function attachWithToggle(input, container) {
    if (!input || !container) return;
    let label = container.querySelector('.code-english-toggle');
    if (!label) {
      label = document.createElement('label');
      label.className = 'code-english-toggle';
      label.dataset.codeEnglish = '1';
      label.title = '默认只允许英文字符；取消勾选可输入中文注释';
      label.innerHTML = '<input type="checkbox">仅英文';
      container.appendChild(label);
    }
    attach(input, label.querySelector('input'));
  }
  window.PyStepCodeGuard = Object.freeze({ attach, attachWithToggle, setEnabled, get enabled() { return enabled; } });
})();
