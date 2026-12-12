/* A small local notepad test bench: write code, run it, keep the draft. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const KEY = 'pystep.scratchpad.v1';
  const languages = {python:'Python', javascript:'JavaScript', typescript:'TypeScript', go:'Go', c:'C', sql:'SQL / SQLite'};
  const modes = {python:['stdin','function'],javascript:['stdin','function'],typescript:['stdin','function'],go:['stdin'],c:['stdin'],sql:['function']};
  const samples = {
    python: {stdin:'print("Hello, PyStep!")\n', function:'def solve(n):\n    return n * 2\n'},
    javascript: {stdin:'console.log("Hello, PyStep!");\n', function:'function solve(n) {\n  return n * 2;\n}\n'},
    typescript: {stdin:'const message: string = "Hello, PyStep!";\nconsole.log(message);\n', function:'function solve(n: number): number {\n  return n * 2;\n}\n'},
    go: {stdin:'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Hello, PyStep!")\n}\n'},
    c: {stdin:'#include <stdio.h>\n\nint main(void) {\n    printf("Hello, PyStep!\\n");\n    return 0;\n}\n'},
    sql: {function:'SELECT 1 AS answer;\n'}
  };
  const state = {language:'python', mode:'stdin', code:'', input:'', expected:'', compare:false, setupSql:'', split:62};
  let busy = false;
  let resultHtml = '';
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (saved.language in languages) state.language = saved.language;
      if (modes[state.language].includes(saved.mode)) state.mode = saved.mode;
      if (typeof saved.code === 'string') state.code = saved.code;
      if (typeof saved.input === 'string') state.input = saved.input;
      if (typeof saved.expected === 'string') state.expected = saved.expected;
      state.compare = saved.compare === true;
      if (typeof saved.setupSql === 'string') state.setupSql = saved.setupSql;
      if (Number.isFinite(saved.split)) state.split = Math.max(40, Math.min(72, Number(saved.split)));
    }
  } catch (_) { /* Start with a clean notepad. */ }
  if (!state.code) state.code = samples[state.language][state.mode] || '';

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) { /* Keep working without storage. */ }
  }
  function setStatus(text, kind = '') {
    const node = $('#scratch-status');
    if (!node) return;
    node.textContent = text;
    node.dataset.kind = kind;
  }
  function updateHighlight() {
    const editor = $('#scratch-code'), highlight = $('#scratch-highlight'), shell = $('#scratch-editor-shell');
    if (!editor || !highlight) return;
    const hasSyntax = !!window.PyStepSyntax;
    shell?.setAttribute('data-highlight', hasSyntax ? 'on' : 'off');
    highlight.innerHTML = hasSyntax ? window.PyStepSyntax.highlight(editor.value, state.language) : esc(editor.value);
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  }
  function syncModes() {
    if (!modes[state.language].includes(state.mode)) state.mode = modes[state.language][0];
  }
  function payload() {
    const code = $('#scratch-code').value;
    const body = {language:state.language, execution_mode:state.mode, code, mode:'run'};
    if (state.mode === 'stdin') {
      body.stdin = $('#scratch-input').value;
    } else if (state.language === 'sql') {
      body.args = [];
      if ($('#scratch-setup').value.trim()) body.setup_sql = $('#scratch-setup').value;
    } else {
      try {
        const args = JSON.parse($('#scratch-input').value || '[]');
        if (!Array.isArray(args)) throw new Error();
        body.args = args;
      } catch (_) {
        throw new Error('函数参数需要合法 JSON 数组，例如 [2] 或 [2, 3]。');
      }
    }
    if ($('#scratch-compare').checked) {
      const expected = $('#scratch-expected').value;
      if (state.mode === 'stdin') body.expected = expected;
      else {
        try { body.expected = JSON.parse(expected); }
        catch (_) { throw new Error('预期结果需要合法 JSON，例如 4。'); }
      }
    }
    return body;
  }
  function resultHtmlFor(result) {
    const labels = {executed:'✓ 运行完成', matched:'✓ 与预期一致', mismatch:'× 与预期不一致', syntax_error:'× 语法错误', runtime_error:'× 运行错误', timeout:'× 运行超时', missing_dependency:'× 缺少运行环境', output_limit:'× 输出过多'};
    const item = result.cases?.[0] || {};
    const error = result.error || item.error;
    const actual = state.mode === 'stdin' ? String(item.stdout ?? item.actual ?? '') : JSON.stringify(item.actual, null, 2);
    return `<div class="scratch-result ${['executed','matched'].includes(result.status) ? 'pass' : 'fail'}"><div class="scratch-result-head">${esc(labels[result.status] || result.status)}<small>${result.duration_ms != null ? `${Math.round(result.duration_ms)} ms` : ''}</small></div>${error ? `<pre class="scratch-error">${esc(error.type || '错误')}${error.line ? ` · 第 ${Number(error.line)} 行` : ''}\n${esc(error.message || '')}</pre>` : ''}<div class="scratch-output"><strong>实际输出</strong><pre>${esc(actual || '（没有输出）')}</pre></div>${item.stderr ? `<div class="scratch-output"><strong>stderr</strong><pre>${esc(item.stderr)}</pre></div>` : ''}${item.stdout && state.mode !== 'stdin' ? `<div class="scratch-output"><strong>stdout</strong><pre>${esc(item.stdout)}</pre></div>` : ''}</div>`;
  }
  async function run() {
    if (busy) return;
    const button = $('#scratch-run');
    let body;
    try { body = payload(); }
    catch (error) { setStatus(error.message, 'error'); return; }
    if (!body.code.trim()) { setStatus('先写一点代码再运行。', 'error'); return; }
    busy = true;
    button.disabled = true;
    button.textContent = '运行中…';
    setStatus('正在本机运行…');
    try {
      const response = await fetch('/api/scratchpad', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || '运行失败。');
      resultHtml = resultHtmlFor(result);
      $('#scratch-result').innerHTML = resultHtml;
      setStatus(result.status === 'matched' ? '运行完成，和你的预期一致。' : '运行完成。', 'success');
      if (['executed','matched'].includes(result.status)) window.dispatchEvent(new CustomEvent('pystep:play-event', {detail:{kind:'run'}}));
    } catch (error) {
      resultHtml = `<div class="scratch-result fail"><div class="scratch-result-head">× 运行失败</div><p>${esc(error.message)}</p></div>`;
      if ($('#scratch-result')) $('#scratch-result').innerHTML = resultHtml;
      setStatus(error.message, 'error');
    } finally {
      busy = false;
      if ($('#scratch-run')) { $('#scratch-run').disabled = false; $('#scratch-run').textContent = '▷ 运行代码'; }
    }
  }
  function render() {
    syncModes();
    const languageOptions = Object.entries(languages).map(([value,label]) => `<option value="${value}" ${state.language===value?'selected':''}>${label}</option>`).join('');
    const modeOptions = modes[state.language].map(mode => `<option value="${mode}" ${state.mode===mode?'selected':''}>${mode==='stdin'?'完整脚本 / 标准输入':'solve 函数 / SQL 查询'}</option>`).join('');
    const inputLabel = state.mode === 'stdin' ? '标准输入 stdin' : state.language === 'sql' ? '查询参数（JSON 数组，可空）' : '函数参数（JSON 数组）';
    $('#main-content').innerHTML = `<div class="page-heading"><div><div class="eyebrow">SCRATCHPAD / TEST BENCH</div><h1>草稿本测试台</h1><p>随手写一段代码，在本机运行，看看输入输出。草稿只保存在当前浏览器。</p></div><div class="scratch-actions"><button class="button" id="scratch-sample">载入示例</button><button class="button" id="scratch-clear">清空草稿</button><button class="button primary" id="scratch-run">▷ 运行代码</button></div></div><div class="scratch-layout" style="--scratch-share:${state.split}%"><section class="panel scratch-editor-panel"><div class="scratch-toolbar"><label>语言<select id="scratch-language" class="field">${languageOptions}</select></label><label>运行方式<select id="scratch-mode" class="field">${modeOptions}</select></label><span class="scratch-save" id="scratch-status">草稿已自动保存</span></div><div class="scratch-editor-shell" id="scratch-editor-shell"><pre class="scratch-highlight" id="scratch-highlight" aria-hidden="true"></pre><textarea id="scratch-code" class="scratch-code" spellcheck="false" wrap="off" aria-label="草稿代码编辑器">${esc(state.code)}</textarea></div><div class="scratch-foot"><span>Ctrl / ⌘ + Enter 运行 · 草稿自动保存在当前浏览器</span><button class="button small" id="scratch-copy">复制代码</button></div></section><section class="panel scratch-side"><div class="section-heading"><h2>运行设置</h2><span>本地执行</span></div>${state.language==='sql' ? `<label for="scratch-setup">建表 SQL（可选）</label><textarea id="scratch-setup" class="field scratch-input" spellcheck="false">${esc(state.setupSql)}</textarea>` : ''}<label for="scratch-input">${inputLabel}</label><textarea id="scratch-input" class="field scratch-input" spellcheck="false" placeholder="${state.mode==='stdin'?'例如：2 3':'例如：[2]'}">${esc(state.input)}</textarea><label class="scratch-compare"><input type="checkbox" id="scratch-compare" ${state.compare?'checked':''}>和我的预期比较</label><textarea id="scratch-expected" class="field scratch-input" spellcheck="false" placeholder="预期结果（${state.mode==='stdin'?'文本':'JSON'}）" ${state.compare?'':'hidden'}>${esc(state.expected)}</textarea><button class="button primary scratch-run-side" id="scratch-run-side">▷ 运行代码</button><div id="scratch-result" class="scratch-result-host">${resultHtml || '<div class="scratch-empty"><span>›_</span><p>写代码，点运行，结果会出现在这里。</p></div>'}</div></section><div class="split-handle scratch-split" id="scratch-split" role="separator" aria-orientation="vertical" aria-label="拖动调整代码区与运行设置宽度" aria-valuemin="40" aria-valuemax="72" aria-valuenow="${state.split}" tabindex="0"></div></div>`;
    $('#scratch-code').value = state.code;
    updateHighlight();
    bind();
    setStatus('草稿已自动保存');
  }
  function bind() {
    const editor = $('#scratch-code');
    editor.oninput = () => {
      state.code = editor.value;
      save();
      updateHighlight();
      setStatus('草稿已自动保存');
    };
    editor.onscroll = updateHighlight;
    editor.onkeydown = event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void run(); }
      if (event.key === 'Tab') {
        event.preventDefault();
        const start = editor.selectionStart, end = editor.selectionEnd;
        editor.setRangeText('    ', start, end, 'end');
        editor.dispatchEvent(new Event('input'));
      }
    };
    $('#scratch-language').onchange = event => {
      state.language = event.target.value;
      syncModes();
      if (!editor.value.trim()) state.code = samples[state.language][state.mode] || '';
      resultHtml = '';
      save();
      render();
    };
    $('#scratch-mode').onchange = event => { state.mode = event.target.value; resultHtml = ''; save(); render(); };
    $('#scratch-input').oninput = event => { state.input = event.target.value; save(); };
    $('#scratch-setup') && ($('#scratch-setup').oninput = event => { state.setupSql = event.target.value; save(); });
    $('#scratch-expected').oninput = event => { state.expected = event.target.value; save(); };
    $('#scratch-compare').onchange = event => { state.compare = event.target.checked; save(); render(); };
    $('#scratch-run').onclick = run;
    $('#scratch-run-side').onclick = run;
    $('#scratch-sample').onclick = () => {
      state.code = samples[state.language][state.mode] || '';
      resultHtml = '';
      save();
      render();
    };
    $('#scratch-clear').onclick = () => {
      if (!window.confirm('清空草稿本的代码和运行设置？')) return;
      state.code = '';
      state.input = '';
      state.expected = '';
      state.compare = false;
      state.setupSql = '';
      resultHtml = '';
      save();
      render();
    };
    $('#scratch-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(editor.value); setStatus('代码已复制。', 'success'); }
      catch (_) { setStatus('复制失败，请手动选择代码。', 'error'); }
    };
    const layout = $('.scratch-layout'), split = $('#scratch-split');
    window.PyStepCodeGuard?.attachWithToggle($('#scratch-code'), $('.scratch-foot'));
    if (layout && split && window.PyStepSplit) window.PyStepSplit.bind({
      container: layout, handle: split, current: () => state.split, min: 40, max: 72,
      onChange: value => {
        state.split = Math.round(value);
        layout.style.setProperty('--scratch-share', `${state.split}%`);
      },
      onEnd: save
    });
  }
  window.PyStepScratch = Object.freeze({render});
})();
