/* Fixed lower-left quick-question box with local history and selectable context. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const LANGUAGE_BY_EXTENSION = {py:'python',js:'javascript',ts:'typescript',go:'go',c:'c',sql:'sql'};
  const HISTORY_KEY = 'pystep.ask.history.v1';
  const SETTINGS_KEY = 'pystep.ask.settings.v1';
  const SIZE_KEY = 'pystep.askbox.v1';
  const MIN_WIDTH = 280, MIN_HEIGHT = 220, MAX_WIDTH = 720;
  const dock = $('#ask-dock'), panel = $('#ask-panel'), toggle = $('#ask-toggle'),
    close = $('#ask-close'), form = $('#ask-form'), input = $('#ask-input'),
    sendButton = $('#ask-send'), answer = $('#ask-answer'), status = $('#ask-status'),
    includeContext = $('#ask-include-context'), contextScope = $('#ask-context-scope'),
    resizer = $('#ask-resizer'), historyToggle = $('#ask-history-toggle'),
    historyCount = $('#ask-history-count'), historyPanel = $('#ask-history-panel'),
    historyList = $('#ask-history-list'), historyClear = $('#ask-history-clear'),
    newChat = $('#ask-new');
  if (!dock || !panel || !toggle || !form || !input || !sendButton || !answer) return;
  let busy = false;
  let sizeDrag = null;
  let includeCtx = true;
  let scopeValue = 'all';
  let history = [];
  let conversation = [];
  let pending = null;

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
  function renderConversation() {
    if (!answer) return;
    const parts = conversation.map(turn => `<div class="ask-turn user"><span class="ask-role">你</span><div class="ask-bubble ask-question">${esc(turn.question)}</div></div><div class="ask-turn assistant"><span class="ask-role">DeepSeek</span><div class="ask-bubble ask-markdown">${renderMarkdown(turn.answer)}</div></div>`);
    if (pending) {
      parts.push(`<div class="ask-turn user"><span class="ask-role">你</span><div class="ask-bubble ask-question">${esc(pending.question)}</div></div><div class="ask-turn assistant"><span class="ask-role">DeepSeek</span><div class="ask-bubble ask-thinking">正在思考…</div></div>`);
    }
    answer.innerHTML = parts.join('');
    answer.hidden = !parts.length;
    if (parts.length) answer.scrollTop = answer.scrollHeight;
  }
  function newConversation() {
    conversation = [];
    pending = null;
    answer.innerHTML = '';
    answer.hidden = true;
    input.value = '';
    setHistoryOpen(false);
    setStatus('已开始新对话。');
    input.focus();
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
  function scopedContext(context, mode) {
    if (mode === 'all') return context;
    const keys = mode === 'prompt' ? ['title', 'prompt', 'route'] : ['code', 'file', 'language', 'route'];
    return Object.fromEntries(keys.filter(key => context[key]).map(key => [key, context[key]]));
  }
  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        if (typeof saved.include === 'boolean') includeCtx = saved.include;
        if (['all', 'prompt', 'code'].includes(saved.scope)) scopeValue = saved.scope;
      }
    } catch (_) { /* defaults */ }
    if (includeContext) includeContext.checked = includeCtx;
    if (contextScope) contextScope.value = scopeValue;
    syncContextControls();
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({include: includeCtx, scope: scopeValue})); } catch (_) { /* optional */ }
  }
  function syncContextControls() {
    if (contextScope) contextScope.disabled = !includeCtx;
  }
  function loadHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || 'null');
      if (Array.isArray(saved)) {
        history = saved.filter(item => item && typeof item.question === 'string' && typeof item.answer === 'string').slice(0, 50);
      }
    } catch (_) { history = []; }
    renderHistory();
  }
  function persistHistory() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 50))); }
    catch (_) { setStatus('历史对话保存失败，浏览器存储可能已满。', 'error'); }
  }
  function scopeLabel(scope) {
    return {all:'题目 + 代码', prompt:'仅题目', code:'仅代码', none:'无上下文'}[scope] || '无上下文';
  }
  function renderHistory() {
    if (historyCount) historyCount.textContent = String(history.length);
    if (!historyList) return;
    historyList.innerHTML = history.length ? history.map(item => `<div class="ask-history-item"><button type="button" class="ask-history-load" data-history-load="${esc(item.id)}"><span class="ask-history-question">${esc(item.question)}</span><small>${esc(new Date(item.at).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}))} · ${esc(scopeLabel(item.scope))}</small></button><button type="button" class="ask-history-delete" data-history-delete="${esc(item.id)}" aria-label="删除这条历史对话">×</button></div>`).join('') : '<p class="ask-history-empty">还没有保存的对话。提问成功后会自动保存在这里。</p>';
  }
  function setHistoryOpen(open) {
    if (!historyPanel || !historyToggle) return;
    historyPanel.hidden = !open;
    historyToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      renderHistory();
      answer.hidden = true;
    } else {
      answer.hidden = !(conversation.length || pending);
    }
  }
  function loadHistoryItem(id) {
    const item = history.find(entry => entry.id === id);
    if (!item) return;
    conversation = [{question: item.question, answer: item.answer}];
    pending = null;
    renderConversation();
    setHistoryOpen(false);
    input.value = '';
    setStatus('已加载历史对话，可以继续追问。');
    input.focus();
  }
  function deleteHistoryItem(id) {
    history = history.filter(item => item.id !== id);
    persistHistory();
    renderHistory();
  }
  function addHistory(question, answerText, scope) {
    if (!answerText.trim()) return;
    history.unshift({id:`${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at:Date.now(),
                     question:question.slice(0, 2000), answer:answerText.slice(0, 6000), scope});
    let total = 0;
    history = history.slice(0, 50).filter(item => (total += item.answer.length) <= 180000);
    persistHistory();
    renderHistory();
  }
  if (historyPanel && historyToggle) {
    historyToggle.onclick = () => setHistoryOpen(historyPanel.hidden);
    historyList.addEventListener('click', event => {
      const loadButton = event.target.closest('[data-history-load]');
      if (loadButton) { loadHistoryItem(loadButton.dataset.historyLoad); return; }
      const deleteButton = event.target.closest('[data-history-delete]');
      if (deleteButton) { event.stopPropagation(); deleteHistoryItem(deleteButton.dataset.historyDelete); }
    });
    historyClear?.addEventListener('click', () => {
      if (!history.length) return;
      if (!window.confirm('清空全部本地历史对话？')) return;
      history = [];
      persistHistory();
      renderHistory();
      setStatus('历史对话已清空。');
    });
  }
  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) setHistoryOpen(false);
    if (open) setTimeout(() => input.focus(), 30);
  }
  if (newChat) newChat.onclick = newConversation;
  async function ask() {
    const question = input.value.trim();
    if (!question || busy) return;
    busy = true;
    sendButton.disabled = true;
    setStatus('DeepSeek 正在思考…');
    const payload = {question};
    const scope = includeCtx ? scopeValue : 'none';
    if (includeCtx) {
      const context = scopedContext(collectContext(), scopeValue);
      if (Object.keys(context).length) payload.context = context;
    }
    const prior = conversation.slice(-6).flatMap(turn => [
      {role: 'user', content: turn.question.slice(0, 4000)},
      {role: 'assistant', content: turn.answer.slice(0, 4000)}
    ]);
    if (prior.length) payload.conversation = prior;
    pending = {question};
    renderConversation();
    setHistoryOpen(false);
    input.value = '';
    try {
      const response = await fetch('/api/ai/ask', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message || `请求失败（HTTP ${response.status}）。`);
      const answerText = data.answer || '';
      conversation.push({question, answer: answerText});
      pending = null;
      renderConversation();
      addHistory(question, answerText, scope);
      setStatus(scope === 'none' ? '回答完成（未附带上下文）。' : `回答完成（附带 ${scopeLabel(scope)}）。`);
      window.dispatchEvent(new CustomEvent('pystep:play-event', {detail: {kind: 'ask'}}));
    } catch (error) {
      pending = null;
      renderConversation();
      input.value = question;
      setStatus(error.message || '提问失败，请稍后重试。', 'error');
    } finally {
      busy = false;
      sendButton.disabled = false;
      input.focus();
    }
  }

  if (includeContext) includeContext.onchange = () => {
    includeCtx = includeContext.checked;
    saveSettings();
    syncContextControls();
  };
  if (contextScope) contextScope.onchange = () => { scopeValue = contextScope.value; saveSettings(); };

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

  function clampSize(width, height) {
    return {
      width: Math.max(MIN_WIDTH, Math.min(Math.min(MAX_WIDTH, innerWidth - 24), width)),
      height: Math.max(MIN_HEIGHT, Math.min(innerHeight - 120, height))
    };
  }
  function saveSize(width, height) {
    try { localStorage.setItem(SIZE_KEY, JSON.stringify({width: Math.round(width), height: Math.round(height)})); } catch (_) { /* optional */ }
  }
  function applySize(width, height, remember = false) {
    if (!resizer || innerWidth <= 640) return;
    const size = clampSize(width, height);
    panel.style.width = `${size.width}px`;
    panel.style.height = `${size.height}px`;
    panel.classList.add('is-resized');
    resizer.setAttribute('aria-valuetext', `${Math.round(size.width)} × ${Math.round(size.height)}`);
    if (remember) saveSize(size.width, size.height);
  }
  function resetSize() {
    try { localStorage.removeItem(SIZE_KEY); } catch (_) { /* optional */ }
    panel.style.width = '';
    panel.style.height = '';
    panel.classList.remove('is-resized');
  }
  function loadSize() {
    if (!resizer || innerWidth <= 640) { resetSize(); return; }
    try {
      const saved = JSON.parse(localStorage.getItem(SIZE_KEY) || 'null');
      if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) applySize(saved.width, saved.height);
    } catch (_) { /* default size */ }
  }
  if (resizer) {
    resizer.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      const rect = panel.getBoundingClientRect();
      sizeDrag = {x: event.clientX, y: event.clientY, width: rect.width, height: rect.height};
      resizer.setPointerCapture?.(event.pointerId);
      document.body.classList.add('ask-resizing');
      resizer.focus();
      event.preventDefault();
    });
    resizer.addEventListener('pointermove', event => {
      if (!sizeDrag) return;
      applySize(sizeDrag.width + (event.clientX - sizeDrag.x), sizeDrag.height - (event.clientY - sizeDrag.y));
    });
    const finish = () => {
      if (!sizeDrag) return;
      sizeDrag = null;
      document.body.classList.remove('ask-resizing');
      if (panel.classList.contains('is-resized')) saveSize(panel.offsetWidth, panel.offsetHeight);
    };
    resizer.addEventListener('pointerup', finish);
    resizer.addEventListener('pointercancel', finish);
    resizer.addEventListener('lostpointercapture', finish);
    resizer.addEventListener('dblclick', resetSize);
    resizer.addEventListener('keydown', event => {
      const rect = panel.getBoundingClientRect();
      if (event.key === 'ArrowRight') { event.preventDefault(); applySize(rect.width + 20, rect.height, true); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); applySize(rect.width - 20, rect.height, true); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); applySize(rect.width, rect.height + 20, true); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); applySize(rect.width, rect.height - 20, true); }
      else if (event.key === 'Home') { event.preventDefault(); resetSize(); }
    });
    loadSize();
    window.addEventListener('resize', () => { if (innerWidth <= 640) resetSize(); }, {passive: true});
  }

  loadSettings();
  loadHistory();
})();
