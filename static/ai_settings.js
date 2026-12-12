/* Home DeepSeek API key dialog. The key is sent only to the local server and is never stored in the browser. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  let configured = null;
  let loading = false;

  function paint() {
    const chipState = $('#api-key-chip-state');
    if (chipState) {
      chipState.textContent = configured === true ? '默认密钥已配置' : configured === false ? '未配置' : '检查中';
    }
    const chip = $('#api-key-chip');
    chip?.classList.toggle('configured', configured === true);
    const dialogState = $('#ai-key-state-text');
    if (dialogState) {
      dialogState.textContent = configured === true
        ? '当前默认密钥已配置，可粘贴新的 Key 替换。'
        : configured === false
          ? '尚未配置，请粘贴自己的 DeepSeek API Key。'
          : '正在检查密钥状态…';
    }
    $('#ai-key-state')?.classList.toggle('configured', configured === true);
  }
  async function refresh(force = false) {
    if (loading) return configured;
    if (!force && configured !== null && Date.now() - (refresh.at || 0) < 5000) return configured;
    loading = true;
    try {
      const response = await fetch('/api/ai/status', {cache: 'no-store'});
      const body = await response.json().catch(() => ({}));
      configured = response.ok && body.configured === true;
    } catch (_) {
      configured = null;
    } finally {
      loading = false;
      refresh.at = Date.now();
      paint();
    }
    return configured;
  }
  function sync() {
    if ($('#api-key-chip-state')) void refresh();
  }
  async function open() {
    const dialog = $('#ai-key-dialog');
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    $('#ai-key-message').textContent = '';
    $('#ai-key-input').value = '';
    $('#ai-key-input').type = 'password';
    $('#ai-key-reveal').textContent = '显示';
    await refresh(true);
    $('#ai-key-input').focus();
  }
  async function save() {
    const input = $('#ai-key-input');
    const key = input.value.trim();
    const message = $('#ai-key-message');
    if (!key) { message.textContent = '请粘贴 API Key。'; message.dataset.kind = 'error'; return; }
    const button = $('#ai-key-save');
    button.disabled = true;
    message.textContent = '正在加密保存到本机…';
    delete message.dataset.kind;
    try {
      const response = await fetch('/api/ai/key', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({key})
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error?.message || `保存失败（HTTP ${response.status}）。`);
      configured = true;
      paint();
      input.value = '';
      message.textContent = '已保存到本机 data/deepseek_key.bin，之后 AI 请求会使用这个密钥。';
      message.dataset.kind = 'success';
    } catch (error) {
      message.textContent = error.message || '保存失败，请稍后重试。';
      message.dataset.kind = 'error';
    } finally {
      button.disabled = false;
    }
  }
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-action="ai-key"]');
    if (!trigger) return;
    event.preventDefault();
    void open();
  });
  window.addEventListener('hashchange', () => setTimeout(sync, 120));
  document.addEventListener('DOMContentLoaded', sync, {once: true});
  const close = () => $('#ai-key-dialog')?.close();
  if ($('#ai-key-close')) $('#ai-key-close').onclick = close;
  if ($('#ai-key-cancel')) $('#ai-key-cancel').onclick = close;
  if ($('#ai-key-save')) $('#ai-key-save').onclick = save;
  if ($('#ai-key-reveal')) $('#ai-key-reveal').onclick = () => {
    const input = $('#ai-key-input');
    const revealing = input.type === 'password';
    input.type = revealing ? 'text' : 'password';
    $('#ai-key-reveal').textContent = revealing ? '隐藏' : '显示';
  };
  if ($('#ai-key-input')) $('#ai-key-input').onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); void save(); }
  };
  window.PyStepApiKey = Object.freeze({open, sync, refresh});
})();
