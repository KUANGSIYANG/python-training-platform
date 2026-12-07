/* Fixed lower-left quick-question box. Sends only the question the learner submits. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const LANGUAGE_BY_EXTENSION = {py:'python',js:'javascript',ts:'typescript',go:'go',c:'c',sql:'sql'};
  const dock = $('#ask-dock'), panel = $('#ask-panel'), toggle = $('#ask-toggle'),
    close = $('#ask-close'), form = $('#ask-form'), input = $('#ask-input'),
    sendButton = $('#ask-send'), answer = $('#ask-answer'), status = $('#ask-status'),
    includeContext = $('#ask-include-context');
  if (!dock || !panel || !toggle || !form || !input || !sendButton || !answer) return;
  let busy = false;

  function setStatus(message, kind = 'info') {
    if (!status) return;
    status.textContent = message || '';
    if (message) status.dataset.kind = kind;
    else delete status.dataset.kind;
  }

  function inline(value) {
    return esc(value)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  function renderMarkdown(raw) {
    return String(raw ?? '').split(/```[^\n]*\n?([\s\S]*?)```/g).map((part, index) => {
      if (index % 2 === 1) return `<pre><code>${esc(part.replace(/\n$/, ''))}</code></pre>`;
      return part.split(/\n{2,}/).filter(block => block.trim()).map(block => {
        const lines = block.split('\n');
        if (lines.every(line => /^\s*[-*]\s+/.test(line))) {
          return `<ul>${lines.map(line => `<li>${inline(line.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
        }
        if (lines.every(line => /^\s*\d+[.)]\s+/.test(line))) {
          return `<ol>${lines.map(line => `<li>${inline(line.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
        }
        return `<p>${lines.map(inline).join('<br>')}</p>`;
      }).join('');
    }).join('');
  }

  function collectContext() {
    const context = {};
    const codeEditor = $('#ai-code-editor') || $('#code-editor');
    if (codeEditor && codeEditor.value.trim()) {
      context.code = codeEditor.value.slice(0, 8000);
      const file = $('#ai-active-file')?.textContent?.trim()
        || document.querySelector('.editor-label span:nth-child(2)')?.textContent?.trim() || '';
      if (file) {
        context.file = file.slice(0, 64);
        const extension = file.split('.').pop().toLowerCase();
        if (LANGUAGE_BY_EXTENSION[extension]) context.language = LANGUAGE_BY_EXTENSION[extension];
      }
    }
    const language = $('#ai-language')?.value;
    if (language) context.language = language;
    const prompt = $('#ai-prompt-formatted')?.innerText?.trim();
    if (prompt) context.prompt = prompt.slice(0, 6000);
    const title = document.querySelector('.problem-heading h1, .ai-command-title span:last-child');
    if (title) context.title = title.textContent.trim().slice(0, 200);
    if (location.hash) context.route = location.hash.slice(0, 100);
    return context;
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) setTimeout(() => input.focus(), 30);
  }

  async function ask() {
    const question = input.value.trim();
    if (!question || busy) return;
    busy = true;
    sendButton.disabled = true;
    setStatus('DeepSeek 正在思考…');
    const payload = { question };
    if (includeContext?.checked) payload.context = collectContext();
    try {
      const response = await fetch('/api/ai/ask', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || `请求失败（HTTP ${response.status}）。`);
      answer.innerHTML = renderMarkdown(data.answer || '');
      answer.hidden = false;
      answer.scrollTop = 0;
      input.value = '';
      setStatus('');
      window.dispatchEvent(new CustomEvent('pystep:play-event', {detail: {kind: 'ask'}}));
    } catch (error) {
      setStatus(error.message || '提问失败，请稍后重试。', 'error');
    } finally {
      busy = false;
      sendButton.disabled = false;
      input.focus();
    }
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden));
  close?.addEventListener('click', () => { setOpen(false); toggle.focus(); });
  form.addEventListener('submit', event => { event.preventDefault(); void ask(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
    if (event.key === 'Escape') { setOpen(false); toggle.focus(); }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) setOpen(false);
  });
})();
