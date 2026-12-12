/* One local draft per problem. DeepSeek sees only text the learner submits. */
(() => {
  'use strict';
  const KEY = 'pystep.ai.workspace.v1';
  const OLD_KEY = 'pystep.bootdev.workspace.v1';
  const PENDING_RECORD_KEY = 'pystep.open-ai-record';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const text = (value, limit = 65536) => typeof value === 'string' ? value.slice(0, limit) : '';
  const pretty = value => typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? 'null';
  const languages = {python:'Python',javascript:'JavaScript',typescript:'TypeScript',go:'Go',c:'C',sql:'SQL / SQLite'};
  const validLanguage = value => Object.hasOwn(languages, value) ? value : 'python';
  const validMode = (language, value) => language === 'sql' ? 'function' : ['go','c'].includes(language) ? 'stdin' : value === 'function' ? 'function' : 'stdin';
  const id = () => `draft-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const fileSuffix = {python:'py',javascript:'js',typescript:'ts',go:'go',c:'c',sql:'sql'};
  const defaultNames = {python:['main.py','main_test.py'],javascript:['main.js','main_test.js'],
    typescript:['main.ts','main_test.ts'],go:['main.go','main_test.go'],c:['main.c','main_test.c'],sql:['query.sql']};
  const filePattern = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
  const validFile = name => typeof name === 'string' && filePattern.test(name);
  const defaultFiles = (language, main = '', test = '') =>
    defaultNames[language].map((name, index) => ({name, content: index === 0 ? main : index === 1 ? test : ''}));
  const newDraft = values => {
    const language = validLanguage(values?.language);
    const draft = {id:id(), englishPrompt:'', initialCode:'', initialTestCode:'', answerCode:'',
      files:defaultFiles(language, values?.initialCode || '', values?.initialTestCode || ''),
      activeFile:0, language, mode:'stdin', input:'', expected:'', compare:false, setupSql:'',
      translation:'', hints:[], evaluation:null, locked:false, savedId:null, aiAssisted:false,
      createdAt:Date.now(), updatedAt:Date.now(), ...values};
    draft.language = validLanguage(draft.language);
    draft.mode = validMode(draft.language, draft.mode);
    if (!Array.isArray(draft.files) || !draft.files.length) {
      draft.files = defaultFiles(draft.language, draft.initialCode, draft.initialTestCode);
    }
    if (!Number.isInteger(draft.activeFile) || draft.activeFile < 0 || draft.activeFile >= draft.files.length) {
      draft.activeFile = 0;
    }
    return draft;
  };
  const title = draft => text(draft.englishPrompt.trim().split('\n')[0] || draft.label || '未命名题目', 48);
  const mainFile = draft => draft.files[0];
  const testFile = draft => draft.files.find((file, index) => index > 0 && /test/i.test(file.name)) || null;
  const hasTestCode = draft => {
    const file = testFile(draft);
    return !!file && file.content.split('\n').some(line => {
      const trimmed = line.trim();
      return trimmed && !trimmed.startsWith('#');
    });
  };
  const activeFile = draft => draft.files[Math.min(draft.activeFile || 0, draft.files.length - 1)];
  const fileSignature = draft => draft.files.map(file => file.name + '\u0000' + file.content).join('\u0001');
  const fileBadge = name => name.split('.').pop().slice(0, 2).toUpperCase();
  const usesPytest = draft => draft.files.some(file =>
    /^\s*(?:import pytest|from pytest)\b/m.test(file.content) || /^\s*(?:def test_|class Test)/m.test(file.content));
  function sanitizeFiles(raw, language, fallbackMain) {
    const seen = new Set(), files = [];
    if (Array.isArray(raw)) {
      for (const item of raw.slice(0, 8)) {
        if (!item || typeof item !== 'object' || !validFile(item.name) || seen.has(item.name)) continue;
        seen.add(item.name);
        files.push({name:item.name, content:text(item.content)});
      }
    }
    return files.length ? files : defaultFiles(language, fallbackMain);
  }
  function sanitizeDraft(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
    const language = validLanguage(raw.language);
    const files = sanitizeFiles(raw.files, language, text(raw.answerCode));
    return newDraft({id:text(raw.id, 80),englishPrompt:text(raw.englishPrompt, 30000),initialCode:text(raw.initialCode),
      initialTestCode:text(raw.initialTestCode),answerCode:text(raw.answerCode),files,
      activeFile:Number.isInteger(raw.activeFile) ? raw.activeFile : 0,
      language,mode:validMode(language, raw.mode),input:text(raw.input),
      expected:text(raw.expected),compare:raw.compare === true,setupSql:text(raw.setupSql),
      translation:text(raw.translation, 30000),hints:Array.isArray(raw.hints) ? raw.hints.slice(0,3).map(h => text(h,10000)) : [],
      evaluation:raw.evaluation && typeof raw.evaluation === 'object' ? raw.evaluation : null,
      locked:raw.locked === true,savedId:typeof raw.savedId === 'string' ? text(raw.savedId,100) : null,
      aiAssisted:raw.aiAssisted === true,
      createdAt:Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      updatedAt:Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),label:text(raw.label,80)});
  }
  function loadState() {
    const state = {version:1,activeId:null,drafts:[],oldMigrated:false,migrationCount:0,split:38};
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && saved.version === 1 && Array.isArray(saved.drafts)) {
        state.drafts = saved.drafts.map(sanitizeDraft).filter(Boolean);
        state.activeId = typeof saved.activeId === 'string' ? saved.activeId : null;
        state.oldMigrated = saved.oldMigrated === true;
        state.split = Math.max(28, Math.min(65, Number(saved.split) || 38));
      }
    } catch (_) { /* A damaged draft should not prevent opening the workspace. */ }
    if (!state.drafts.length) state.drafts.push(newDraft({}));
    if (!state.drafts.some(d => d.id === state.activeId)) state.activeId = state.drafts[0].id;
    return state;
  }
  let state = loadState();
  let legacyAvailable = false;
  try { legacyAvailable = !!JSON.parse(localStorage.getItem(OLD_KEY) || 'null')?.sessions; }
  catch (_) { /* The old browser data is left untouched if it cannot be read. */ }
  let capabilities = {};
  let configured = null;
  let statusLoaded = false;
  let statusError = false;
  let solvedItems = [];
  let solvedLoaded = false;
  let solvedLoading = false;
  let solvedRefreshQueued = false;
  let solvedRecord = null;
  let tab = 'english';
  let busy = false;
  let trace = [];
  let traceIndex = 0;
  let localResult = null;
  let diagnosticLine = null;
  let celebrateId = null;
  let completions = [];
  let completionIndex = 0;
  let editorResizeObserver = null;
  const active = () => state.drafts.find(d => d.id === state.activeId) || state.drafts[0];
  function importLegacy() {
    let old;
    try { old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null'); }
    catch (_) { showMessage('旧工作台草稿无法读取；原数据没有删除。','error'); return; }
    if (!old?.sessions || typeof old.sessions !== 'object') { showMessage('没有找到可导入的旧工作台草稿。','error'); return; }
    let count = 0;
    for (const [key,entry] of Object.entries(old.sessions)) {
      if (!entry || typeof entry.code !== 'string' || !entry.code.trim()) continue;
      const [rawLanguage,rawMode] = key.split(':');
      const language = validLanguage(rawLanguage);
      state.drafts.push(newDraft({label:`旧工作台 · ${languages[language]} ${rawMode === 'function' ? '函数' : '脚本'}`,
        initialCode:text(entry.code),answerCode:text(entry.code),language,mode:validMode(language,rawMode),
        input:text(entry.input),expected:text(entry.expected),compare:entry.compare === true,setupSql:text(entry.setupSql)}));
      count++;
    }
    if (!count) { showMessage('旧工作台没有可导入的草稿。','info'); return; }
    state.oldMigrated = true;
    state.migrationCount = count;
    save();render();
    showMessage(count ? `已导入 ${count} 份旧工作台代码草稿；旧数据仍保留。` : '旧工作台没有可导入的代码草稿；旧数据仍保留。','success');
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); if ($('#ai-save-status')) $('#ai-save-status').textContent = '草稿已保存到当前浏览器'; return true; }
    catch (_) { if ($('#ai-save-status')) $('#ai-save-status').textContent = '保存失败：请减少草稿数量并备份代码'; return false; }
  }
  save();
  async function api(path, options = {}) {
    const response = await fetch(path, options);
    let body;
    try { body = await response.json(); } catch (_) { throw new Error('本地服务返回了无法读取的内容。'); }
    if (!response.ok) throw new Error(body.error?.message || `请求失败（HTTP ${response.status}）。`);
    return body;
  }
  const post = (path, body) => api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  function capture() {
    if (solvedRecord || !$('#ai-draft-select')) return;
    const draft = active();
    if (!draft.locked) {
      draft.englishPrompt = $('#ai-english-input')?.value || '';
      draft.initialCode = $('#ai-original-input')?.value || '';
      draft.initialTestCode = $('#ai-original-test')?.value || '';
      draft.language = validLanguage($('#ai-language')?.value);
      draft.mode = validMode(draft.language,$('#ai-mode')?.value);
    } else {
      const editor = $('#ai-code-editor');
      if (editor) {
        const file = activeFile(draft);
        if (file && editor.value !== file.content) {
          file.content = editor.value;
          draft.answerCode = draft.files[0].content;
          draft.evaluation = null;
          draft.savedId = null;
          localResult = null;
          trace = [];
          diagnosticLine = null;
          if ($('#ai-eval-result')) $('#ai-eval-result').innerHTML = evaluationHtml(null,null);
        }
      }
      const testChanged = draft.input !== ($('#ai-input')?.value || '') || draft.expected !== ($('#ai-expected')?.value || '') || draft.compare !== ($('#ai-compare')?.checked === true) || draft.setupSql !== ($('#ai-setup-sql')?.value || '');
      draft.input = $('#ai-input')?.value || '';
      draft.expected = $('#ai-expected')?.value || '';
      draft.compare = $('#ai-compare')?.checked === true;
      draft.setupSql = $('#ai-setup-sql')?.value || '';
      if (testChanged) { localResult = null; trace = []; }
      if (!localResult && $('#ai-local-result')) $('#ai-local-result').innerHTML = '<p>测试条件或代码已修改，请重新本地运行。</p>';
    }
    draft.updatedAt = Date.now();
    save();
  }
  function showMessage(message, kind = 'info') {
    const target = $('#ai-message');
    if (target) { target.textContent = message; target.dataset.kind = kind; }
  }
  function tabsHtml() {
    return [['english','英文题干'],['translation','中文翻译'],['hints','AI 提示'],['initial','初始代码']]
      .map(([key,label]) => `<button type="button" class="panel-tab ${tab===key?'active':''}" data-ai-tab="${key}" role="tab" aria-selected="${tab===key}">${label}</button>`).join('');
  }
  function formatPrompt(raw) {
    const lines = String(raw || '').replace(/\r\n?/g,'\n').split('\n');
    const out = [], paragraph = [], list = [];
    let listOrdered = false, fenced = false, code = [];
    const inline = line => esc(line).replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
    const flushParagraph = () => { if(paragraph.length) { out.push('<p>'+paragraph.map(inline).join('<br>')+'</p>'); paragraph.length=0; } };
    const flushList = () => { if(list.length) { const tag=listOrdered?'ol':'ul';out.push('<'+tag+'>'+list.map(item=>'<li>'+inline(item)+'</li>').join('')+'</'+tag+'>');list.length=0; } };
    const flushCode = () => { out.push('<pre><code>'+esc(code.join('\n'))+'</code></pre>');code=[]; };
    for(const line of lines) {
      if(fenced) {
        if(/^\s*\x60\x60\x60/.test(line)) { flushCode();fenced=false; }
        else code.push(line);
        continue;
      }
      if(/^\s*\x60\x60\x60/.test(line)) { flushParagraph();flushList();fenced=true;continue; }
      const heading=line.match(/^\s*(#{1,4})\s+(.+)$/);
      const section=line.match(/^\s*((?:Input|Output|Examples?|Constraints?|Notes?|Sample Input|Sample Output|Explanation|Task|Problem|Description)(?:\s+\d+)?)\s*:\s*(.*)$/i);
      const bullet=line.match(/^\s*([-*+]|\d+[.)])\s+(.+)$/);
      if(heading) { flushParagraph();flushList();out.push('<h3>'+inline(heading[2])+'</h3>');continue; }
      if(section) { flushParagraph();flushList();out.push('<h3>'+inline(section[1])+':</h3>');if(section[2])paragraph.push(section[2]);continue; }
      if(bullet) {
        flushParagraph();
        const ordered=/^\d/.test(bullet[1]);
        if(list.length&&listOrdered!==ordered)flushList();
        listOrdered=ordered;list.push(bullet[2]);continue;
      }
      if(!line.trim()) { flushParagraph();flushList();continue; }
      flushList();paragraph.push(line);
    }
    flushParagraph();flushList();if(fenced)flushCode();
    return out.join('') || '<p class="ai-muted">题干为空。</p>';
  }
  function problemHtml(draft) {
    if (!draft.locked) return `<div class="ai-setup"><h2>录入一道题</h2><p>先粘贴英文题干、最初给出的代码和可选的测试文件。点击“开始”后，这些原文会单独保留，后续只编辑答案。</p>
      <label for="ai-english-input">英文题干</label><textarea id="ai-english-input" class="field" maxlength="20000" spellcheck="false" placeholder="Paste the original English problem statement here…">${esc(draft.englishPrompt)}</textarea>
      <label for="ai-original-input">最初的代码（可留空）</label><textarea id="ai-original-input" class="field ai-original-entry" maxlength="64000" spellcheck="false" placeholder="Paste the starter code or your first attempt here…">${esc(draft.initialCode)}</textarea>
      <label for="ai-original-test">最初的测试代码 main_test.py（可留空）</label><textarea id="ai-original-test" class="field ai-original-entry" maxlength="64000" spellcheck="false" placeholder="Paste the starter test file here (optional)…">${esc(draft.initialTestCode)}</textarea>
      <div class="ai-setup-pickers"><label>语言<select id="ai-language" class="field">${Object.entries(languages).map(([value,label])=>`<option value="${value}" ${draft.language===value?'selected':''}>${label}</option>`).join('')}</select></label>
      <label>运行方式<select id="ai-mode" class="field"><option value="stdin" ${draft.mode==='stdin'?'selected':''} ${draft.language==='sql'?'disabled':''}>完整脚本 / 标准输入</option><option value="function" ${draft.mode==='function'?'selected':''} ${['go','c'].includes(draft.language)?'disabled':''}>solve 函数 / SQL 查询</option></select></label></div>
      <button class="button primary" id="ai-start">锁定原文并开始写答案 →</button></div>`;
    const translation = draft.translation ? `<div class="ai-readable">${esc(draft.translation)}</div>` : '<p class="ai-muted">还没有中文翻译。</p>';
    const hints = draft.hints.length ? draft.hints.map((hint,i)=>`<div class="ai-hint"><strong>提示 ${i+1}</strong><p>${esc(hint)}</p></div>`).join('') : '<p class="ai-muted">先独立尝试；卡住时再请求逐步提示。</p>';
    const content = {english:`<div class="ai-readable ai-formatted-prompt" id="ai-prompt-formatted">${formatPrompt(draft.englishPrompt)}</div>`,translation,hints,
      initial:`<pre class="ai-initial-code" id="ai-initial-code">${esc(draft.initialCode || '这道题没有初始代码。')}</pre>`}[tab];
    const action = tab==='translation' ? '<button class="button" id="ai-translate">用 DeepSeek 翻译</button>' : tab==='hints' ? `<button class="button" id="ai-hint" ${draft.hints.length>=3?'disabled':''}>${draft.hints.length>=3?'已显示 3 条提示':'获取下一条提示'}</button>` : '';
    return `<div class="panel-tabs" role="tablist" aria-label="题目内容">${tabsHtml()}</div><div class="ai-problem-content">${content}${action}</div>`;
  }
  function recordFiles(record) {
    if (Array.isArray(record.files) && record.files.length) {
      return record.files.filter(item => item && validFile(item.name))
        .map(item => ({name:item.name, content:text(item.content)}));
    }
    const language = validLanguage(record.language);
    const files = [{name:defaultNames[language][0], content:text(record.answer_code)}];
    if (record.test_code) files.push({name:defaultNames[language][1] || 'main_test.py', content:text(record.test_code)});
    return files;
  }
  function recordHtml(record) {
    const final = recordFiles(record).map(file => `<h3>最终文件 · ${esc(file.name)}</h3><pre class="ai-initial-code">${esc(file.content || '（空）')}</pre>`).join('');
    return `<div class="panel-tabs"><span class="ai-record-label">已保存 · AI 评估通过</span></div><div class="ai-problem-content"><h2>${esc(record.title || text((record.english_prompt || '').split('\n')[0],48) || '已完成题目')}</h2><h3>英文题干</h3><div class="ai-readable ai-formatted-prompt" id="ai-prompt-formatted">${formatPrompt(record.english_prompt)}</div><h3>AI 中文翻译</h3><div class="ai-readable">${esc(record.chinese_translation)}</div><h3>最初代码</h3><pre class="ai-initial-code" id="ai-initial-code">${esc(record.initial_code || '（空）')}</pre>${record.initial_test_code?`<h3>最初测试代码</h3><pre class="ai-initial-code">${esc(record.initial_test_code)}</pre>`:''}${final}</div>`;
  }
  function editorHtml(draft) {
    if (solvedRecord) return `<div class="ai-editor-filebar"><span class="file-icon python-icon">✓</span> 已保存的答案 · ${esc(languages[validLanguage(solvedRecord.language)])}</div><pre class="ai-saved-answer" id="ai-saved-answer">${esc(solvedRecord.answer_code)}</pre><div class="ai-editor-actions"><button class="button" id="ai-copy-record">复制为新草稿</button><button class="button" id="ai-close-record">返回当前草稿</button></div>`;
    if (!draft.locked) return '<div class="ai-editor-placeholder"><span>⌘</span><h2>先在左侧录入题目</h2><p>原始代码会复制进答案编辑器；原文会保留，用于对照和保存。</p></div>';
    const file = activeFile(draft), index = draft.files.indexOf(file);
    const modeHelp = draft.mode==='stdin' ? '标准输入（原始文本）' : draft.language==='sql' ? 'SQL 使用下方建表数据' : 'solve 参数数组（JSON）';
    const test = testFile(draft);
    const pyTest = usesPytest(draft);
    const runHelp = ['python','javascript','typescript'].includes(draft.language) && test && hasTestCode(draft)
      ? (pyTest ? `运行时会用 pytest 执行 ${test.name}` : `运行时会执行 ${test.name}；标准输入会传给它`)
      : modeHelp;
    const tabs = draft.files.map((item,i)=>`<button type="button" role="tab" class="ai-file-tab ${i===index?'active':''}" data-ai-file="${i}" aria-selected="${i===index}" title="${esc(item.name)}"><span class="ai-file-badge">${esc(fileBadge(item.name))}</span><span class="ai-file-name">${esc(item.name)}</span>${i>0?`<span class="ai-file-close" data-ai-close="${i}" role="presentation" title="删除文件">×</span>`:''}</button>`).join('');
    return `<div class="ai-file-tabs" role="tablist" aria-label="项目文件">${tabs}${draft.language==='sql'?'':'<button type="button" class="ai-file-add" id="ai-add-file" title="新建文件" aria-label="新建文件">＋</button>'}</div>
      <div class="ai-editor-filebar"><span class="file-icon ${draft.language==='python'?'python-icon':draft.language==='sql'?'sql-icon':'js-icon'}">${esc(languages[draft.language].slice(0,2))}</span><span id="ai-active-file">${esc(file.name)}</span><span class="ai-editor-mode">${esc(languages[draft.language])} · ${draft.mode==='stdin'?'完整脚本':'solve 函数 / 查询'}</span>${draft.aiAssisted?'<span class="ai-assisted-tag" title="主文件来自 AI 生成的完整答案">AI 答案</span>':''}<span id="ai-save-status">草稿已保存到当前浏览器</span></div>
      <div class="ai-editor-surface"><div class="ai-line-numbers" id="ai-line-numbers" aria-hidden="true"></div><textarea id="ai-code-editor" class="ai-code-editor" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" wrap="off" maxlength="64000" aria-label="答案代码编辑器" aria-autocomplete="list" aria-controls="ai-completions">${esc(file.content)}</textarea><pre class="ai-highlight" id="ai-highlight" aria-hidden="true"></pre><div class="ai-completions" id="ai-completions" role="listbox" aria-label="代码补全建议" hidden></div></div>
      <div class="ai-editor-actions"><button class="button" id="ai-run" title="运行当前项目（Ctrl + Enter）">▷ 运行 Run</button><button class="button" id="ai-trace" title="逐步观察 main.py" ${draft.language==='python'?'':'disabled'}>◎ 逐步观察</button><button class="button" id="ai-solve" title="让 DeepSeek 生成完整答案并填入主文件">◇ AI 给答案</button><button class="button primary" id="ai-submit" title="提交给 DeepSeek 审阅（Ctrl + Shift + Enter）">✓ 提交 Submit</button></div>
      <details class="ai-test-inputs"><summary>自填测试输入与预期 · ${esc(runHelp)}</summary><div>
        ${draft.language==='sql'?`<label for="ai-setup-sql">建表与测试数据 SQL</label><textarea id="ai-setup-sql" class="field" maxlength="65536" spellcheck="false">${esc(draft.setupSql)}</textarea>`:''}
        ${draft.language==='sql'?'':`<label for="ai-input">${esc(runHelp)}</label><textarea id="ai-input" class="field" maxlength="65536" spellcheck="false">${esc(draft.input)}</textarea>`}
        <label class="ai-checkbox"><input id="ai-compare" type="checkbox" ${draft.compare?'checked':''}> 与我填写的预期比较</label><label for="ai-expected">${draft.mode==='stdin'?'预期标准输出':draft.language==='sql'?'预期查询结果（JSON）':'预期返回值（JSON）'}</label><textarea id="ai-expected" class="field" maxlength="65536" spellcheck="false">${esc(draft.expected)}</textarea></div></details>
      <div class="ai-results"><div class="ai-results-tabs"><span>运行与评估</span><small>本地测试和 AI 意见分别显示</small></div><div id="ai-local-result" class="ai-result-block">${localResult || '<p>可先本地运行，再请求 AI 评估。</p>'}</div><div id="ai-eval-result" class="ai-result-block">${evaluationHtml(draft.evaluation,draft.savedId)}</div></div>`;
  }
  function evaluationHtml(result,savedId) {
    if (!result) return '<p>AI 尚未审阅这道题。点击「提交 Submit」交给 DeepSeek 判断；审阅属于辅助判断，不等于官方隐藏测试。</p>';
    const label = {correct:'AI 评估通过',incorrect:'AI 发现问题',uncertain:'AI 无法确定'}[result.verdict] || 'AI 评估结果';
    const issues = Array.isArray(result.issues) && result.issues.length ? `<h4>可能的问题</h4><ul>${result.issues.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>` : '';
    const suggestions = Array.isArray(result.suggestions) && result.suggestions.length ? `<h4>建议</h4><ul>${result.suggestions.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>` : '';
    return `<div class="ai-verdict ${result.verdict==='correct'?'pass':result.verdict==='incorrect'?'fail':''}${savedId&&celebrateId===savedId?' ai-celebrate':''}"><strong>${result.verdict==='correct'?'✓ ':''}${esc(label)}</strong>${savedId?'<span>已自动保存到本地</span>':''}</div><p>${esc(result.explanation)}</p>${issues}${suggestions}${result.counterexample?`<h4>反例或边界</h4><pre>${esc(result.counterexample)}</pre>`:''}<p class="ai-advisory">AI 判断可能遗漏边界；请结合本地测试和题目原站的结果复核。</p>`;
  }
  function hydrateRawFields(draft) {
    const rawFields = solvedRecord
      ? [['#ai-initial-code',solvedRecord.initial_code || '（空）'],['#ai-saved-answer',solvedRecord.answer_code || '']]
      : draft.locked
        ? [['#ai-code-editor',activeFile(draft).content],['#ai-input',draft.input],['#ai-expected',draft.expected],['#ai-setup-sql',draft.setupSql],['#ai-initial-code',draft.initialCode || '这道题没有初始代码。']]
        : [['#ai-english-input',draft.englishPrompt],['#ai-original-input',draft.initialCode],['#ai-original-test',draft.initialTestCode]];
    for(const [selector,value] of rawFields) { const element=$(selector);if(element){if(element instanceof HTMLTextAreaElement)element.value=value;else element.textContent=value;} }
  }
  async function openPendingRecord() {
    let recordId = null;
    try {
      recordId = sessionStorage.getItem(PENDING_RECORD_KEY);
      sessionStorage.removeItem(PENDING_RECORD_KEY);
    } catch (_) { return; }
    if (!recordId || !/^[0-9a-f]{64}$/.test(recordId)) return;
    try {
      solvedRecord = await api(`/api/ai/solved/${encodeURIComponent(recordId)}`);
      diagnosticLine = null;
      render();
    } catch (error) {
      showMessage(error.message, 'error');
    }
  }
  function mountAiSplit() {
    const grid = $('.ai-grid'), handle = $('#ai-split');
    if (!grid || !handle || !window.PyStepSplit) return;
    window.PyStepSplit.bind({
      container: grid, handle, current: () => state.split, min: 28, max: 65,
      onChange: value => {
        state.split = Math.round(value);
        grid.style.setProperty('--ai-share', `${state.split}%`);
      },
      onEnd: save
    });
  }
  function render() {
    editorResizeObserver?.disconnect();
    hideCompletions();
    const draft = active();
    const currentTitle = solvedRecord ? '已保存的 AI 评估记录' : title(draft);
    const draftOptions = state.drafts.map(d => `<option value="${esc(d.id)}" ${d.id===state.activeId?'selected':''}>${esc(title(d))}${d.savedId?' ✓':''}</option>`).join('');
    const recordOptions = solvedItems.map(item => `<option value="${esc(item.id)}">${esc(item.title || item.id)}</option>`).join('');
    $('#main-content').innerHTML = `<nav class="activity-bar" aria-label="工作台导航"><a class="activity-brand" href="#ai" aria-label="AI 工作台">p</a><a class="activity-icon active" href="#ai" title="AI 题目工作台" aria-label="AI 题目工作台">◇</a><a class="activity-icon" href="#problems" title="练习题库" aria-label="练习题库">▤</a><a class="activity-icon" href="#mybank" title="我的题库" aria-label="我的题库">▣</a><a class="activity-icon" href="#home" title="学习总览" aria-label="学习总览">⌂</a></nav>
      <div class="ai-commandbar"><div class="ai-command-title"><strong>AI 题目工作台</strong><span>›</span><span>${esc(currentTitle)}</span></div><select id="ai-draft-select" class="ai-command-select" aria-label="切换题目草稿">${draftOptions}</select><button class="button" id="ai-new">＋ 新建题目</button><button class="button" id="ai-delete" ${state.drafts.length===1?'disabled':''}>删除草稿</button>${legacyAvailable&&!state.oldMigrated?'<button class="button" id="ai-import-legacy">导入旧草稿</button>':''}<select id="ai-solved-select" class="ai-command-select" aria-label="已保存的 AI 评估记录"><option value="">已保存的答案（${solvedItems.length}）</option>${recordOptions}</select><button class="button" id="ai-open-solved" ${solvedItems.length?'':'disabled'}>查看</button><a class="button" href="#mybank">我的题库</a><a class="button" href="#problems">原有题库</a></div>
      <div class="ai-grid" style="--ai-share:${state.split}%"><section class="panel ai-problem-panel"><div class="explorer-heading"><span>资源管理器 · 题目与提示</span><span>···</span></div><div class="explorer-folder">⌄ &nbsp;${esc(currentTitle)}</div>${solvedRecord?recordHtml(solvedRecord):problemHtml(draft)}</section>
      <section class="ai-editor-column"><div class="ai-editor-panel">${editorHtml(draft)}</div><div class="ai-footer" id="ai-message" role="status" aria-live="polite">${state.migrationCount?`已导入 ${state.migrationCount} 份旧工作台代码草稿，旧数据仍保留。`:statusError?'无法检查 DeepSeek 配置，请检查本地服务。':configured===false?'DeepSeek 密钥尚未配置；本地运行仍可使用。':'草稿自动保存在浏览器；点击「提交 Submit」由 DeepSeek 审阅，通过后自动存入本地记录。'}</div></section><div class="split-handle ai-split" id="ai-split" role="separator" aria-orientation="vertical" aria-label="拖动调整题目区与代码区宽度" aria-valuemin="28" aria-valuemax="65" aria-valuenow="${state.split}" tabindex="0"></div></div>
      <div class="workbench-statusbar"><span>⌘ PyStep AI 工作区</span><span>${configured===true?'DeepSeek 密钥已配置':statusError?'DeepSeek 状态未知':configured===false?'DeepSeek 尚未配置':'正在检查 DeepSeek 配置'} · ${esc(languages[draft.language])} · ${draft.files.length} 个文件</span></div>`;
    hydrateRawFields(draft);
    bind();
    mountAiSplit();
    updateLines();
    if (!statusLoaded) void refreshStatus();
    if (!solvedLoaded && !solvedLoading) void refreshSolved();
    void openPendingRecord();
  }
  function updateLines() {
    const editor = $('#ai-code-editor'), lines = $('#ai-line-numbers');
    if (!editor || !lines) return;
    lines.innerHTML = Array.from({length:editor.value.split('\n').length},(_,i)=>i+1===diagnosticLine
      ? '<span class="ai-error-gutter" title="本地运行报告第 '+(i+1)+' 行错误">'+(i+1)+'</span>'
      : String(i+1)).join('\n');
    highlightCode();
    syncHighlight();
  }
  function highlightCode() {
    const editor=$('#ai-code-editor'), layer=$('#ai-highlight');
    if(!editor||!layer)return;
    const lines=window.PyStepSyntax
      ? window.PyStepSyntax.highlightLines(editor.value,active().language)
      : editor.value.split('\n').map(esc);
    layer.innerHTML=lines.map((html,index)=>index+1===diagnosticLine
      ? '<span class="ai-error-line" title="本地运行报告第 '+(index+1)+' 行错误">'+(html||' ')+'</span>'
      : html).join('\n')+'\n';
  }
  function syncHighlight() {
    const editor=$('#ai-code-editor'), layer=$('#ai-highlight'), lines=$('#ai-line-numbers');
    if(!editor||!layer)return;
    layer.style.width=editor.clientWidth+'px';
    layer.style.height=editor.clientHeight+'px';
    layer.scrollTop=editor.scrollTop;
    layer.scrollLeft=editor.scrollLeft;
    if(lines)lines.scrollTop=editor.scrollTop;
  }
  function inNonCodeContext(value,position,language) {
    let quote=null, triple=false, lineComment=false, blockComment=false;
    for(let i=0;i<position;i++) {
      const ch=value[i], next=value[i+1];
      if(lineComment) { if(ch==='\n')lineComment=false;continue; }
      if(blockComment) { if(ch==='*'&&next==='/'){blockComment=false;i++;}continue; }
      if(quote) {
        if(ch==='\\'){i++;continue;}
        if(language==='sql'&&ch===quote&&next===quote){i++;continue;}
        if(triple) {
          if(value.slice(i,i+3)===quote.repeat(3)){quote=null;triple=false;i+=2;}
        } else if(ch===quote)quote=null;
        continue;
      }
      if(language==='python'&&ch==='#'){lineComment=true;continue;}
      if(language==='sql'&&ch==='-'&&next==='-'){lineComment=true;i++;continue;}
      if(!['python','sql'].includes(language)&&ch==='/'&&next==='/'){lineComment=true;i++;continue;}
      if(language!=='python'&&ch==='/'&&next==='*'){blockComment=true;i++;continue;}
      if(ch==='"'||ch==="'"||(ch==='\x60'&&['javascript','typescript','go'].includes(language))) {
        quote=ch;
        if(language==='python'&&value.slice(i,i+3)===ch.repeat(3)){triple=true;i+=2;}
      }
    }
    return !!quote||lineComment||blockComment;
  }
  function hideCompletions() {
    completions=[];completionIndex=0;
    const menu=$('#ai-completions');
    if(menu){menu.hidden=true;menu.innerHTML='';}
  }
  function positionCompletions() {
    const editor=$('#ai-code-editor'), menu=$('#ai-completions'), surface=$('.ai-editor-surface');
    if(!editor||!menu||!surface||menu.hidden)return;
    const before=editor.value.slice(0,editor.selectionStart).split('\n');
    const row=before.length-1, column=before[before.length-1].length;
    const idealLeft=58+column*7.8-editor.scrollLeft;
    const left=Math.max(58,Math.min(idealLeft,Math.max(58,surface.clientWidth-260)));
    const idealTop=15+(row+1)*24-editor.scrollTop;
    const top=idealTop+menu.offsetHeight>editor.clientHeight ? Math.max(8,idealTop-menu.offsetHeight-24):idealTop;
    menu.style.left=left+'px';menu.style.top=top+'px';
  }
  function showCompletions() {
    const menu=$('#ai-completions');
    if(!menu||!completions.length)return;
    menu.hidden=false;
    menu.innerHTML=completions.map((item,index)=>
      '<button type="button" role="option" class="ai-completion '+(index===completionIndex?'active':'')+
      '" aria-selected="'+(index===completionIndex)+'" data-ai-completion="'+index+'"><span>'+esc(item.word)+
      '</span><small>'+esc(item.kind)+'</small></button>').join('');
    menu.querySelectorAll('[data-ai-completion]').forEach(button=>{
      button.onmousedown=event=>event.preventDefault();
      button.onclick=()=>acceptCompletion(Number(button.dataset.aiCompletion));
    });
    positionCompletions();
  }
  function updateCompletions() {
    const editor=$('#ai-code-editor');
    if(!editor||document.activeElement!==editor||editor.selectionStart!==editor.selectionEnd){hideCompletions();return;}
    const before=editor.value.slice(0,editor.selectionStart);
    const match=before.match(/[A-Za-z_$][A-Za-z0-9_$]*$/);
    if(!match||match[0].length<2||inNonCodeContext(editor.value,editor.selectionStart,active().language)){hideCompletions();return;}
    const prefix=match[0], language=active().language,
      words=window.PyStepSyntax?.words(language)||{keywordSet:new Set(),builtinSet:new Set()},
      found=new Set(), choices=[];
    const add=(word,kind)=>{
      const same=language==='sql'?word.toLowerCase()===prefix.toLowerCase():word===prefix;
      const starts=language==='sql'?word.toLowerCase().startsWith(prefix.toLowerCase()):word.startsWith(prefix);
      if(!same&&starts&&!found.has(word)){found.add(word);choices.push({word,kind});}
    };
    const identifiers=editor.value.match(/[A-Za-z_$][A-Za-z0-9_$]*/g)||[];
    for(const word of identifiers.slice(0,3000))add(word,'本地符号');
    for(const word of words.builtinSet)add(word,'内置');
    for(const word of words.keywordSet)add(word,'关键字');
    completions=choices.slice(0,8);completionIndex=0;
    if(completions.length)showCompletions();else hideCompletions();
  }
  function acceptCompletion(index) {
    const editor=$('#ai-code-editor'), item=completions[index];
    if(!editor||!item)return;
    const before=editor.value.slice(0,editor.selectionStart);
    const match=before.match(/[A-Za-z_$][A-Za-z0-9_$]*$/);
    if(!match)return;
    editor.setRangeText(item.word,editor.selectionStart-match[0].length,editor.selectionStart,'end');
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    hideCompletions();
    editor.focus();
  }
  function editorKeydown(event) {
    const editor=event.currentTarget;
    if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();hideCompletions();if(event.shiftKey)void evaluate();else void runLocal('run');return;}
    if(completions.length&&!$('#ai-completions')?.hidden) {
      if(event.key==='ArrowDown'||event.key==='ArrowUp') {
        event.preventDefault();
        completionIndex=(completionIndex+(event.key==='ArrowDown'?1:-1)+completions.length)%completions.length;
        showCompletions();return;
      }
      if(event.key==='Tab'||event.key==='Enter'){event.preventDefault();acceptCompletion(completionIndex);return;}
      if(event.key==='Escape'){event.preventDefault();hideCompletions();return;}
    }
    if(event.key==='Tab'){event.preventDefault();editor.setRangeText('    ',editor.selectionStart,editor.selectionEnd,'end');editor.dispatchEvent(new Event('input',{bubbles:true}));}
  }
  function switchFile(index) {
    const draft = active();
    if (!draft.locked || solvedRecord || index === draft.activeFile || !draft.files[index]) return;
    capture();
    draft.activeFile = index;
    diagnosticLine = null;
    save();
    render();
    $('#ai-code-editor')?.focus();
  }
  function closeFile(index) {
    const draft = active();
    if (!draft.locked || solvedRecord || draft.files.length <= 1 || !draft.files[index]) return;
    if (index === 0) { showMessage('主文件不能删除；可以直接修改它的内容。','error'); return; }
    capture();
    const file = draft.files[index];
    if (!window.confirm(`删除文件 ${file.name}？文件内容会从草稿中移除。`)) return;
    draft.files.splice(index, 1);
    if (draft.activeFile >= draft.files.length) draft.activeFile = draft.files.length - 1;
    draft.answerCode = draft.files[0].content;
    draft.evaluation = null;
    draft.savedId = null;
    localResult = null;
    diagnosticLine = null;
    save();
    render();
  }
  function addFile() {
    const draft = active();
    if (!draft.locked || solvedRecord) return;
    if (draft.files.length >= 8) { showMessage('每题最多 8 个文件。','error'); return; }
    capture();
    const suffix = fileSuffix[draft.language] || 'py';
    let suggested = `extra1.${suffix}`, n = 2;
    while (draft.files.some(file => file.name === suggested)) suggested = `extra${n++}.${suffix}`;
    const answer = window.prompt('新文件名（字母、数字、下划线、点和短横线）', suggested);
    if (answer === null) return;
    const name = answer.trim();
    if (!validFile(name) || !name.endsWith('.' + suffix)) {
      showMessage(`文件名不合法；请使用类似 ${suggested} 的名称。`,'error');
      return;
    }
    if (draft.files.some(file => file.name === name)) { showMessage('已有同名文件。','error'); return; }
    draft.files.push({name, content:''});
    draft.activeFile = draft.files.length - 1;
    save();
    render();
    $('#ai-code-editor')?.focus();
  }
  function bind() {
    $('#ai-new').onclick = () => { capture(); const draft = newDraft({}); state.drafts.unshift(draft); state.activeId = draft.id; solvedRecord=null; tab='english';localResult=null;trace=[];diagnosticLine=null;save();render(); };
    $('#ai-delete').onclick = () => { if (state.drafts.length<=1) return;const draft=active();if (!window.confirm(`删除草稿“${title(draft)}”？已保存的正确答案不会删除。`)) return;state.drafts=state.drafts.filter(item=>item.id!==draft.id);state.activeId=state.drafts[0].id;solvedRecord=null;tab='english';localResult=null;trace=[];diagnosticLine=null;save();render(); };
    if ($('#ai-import-legacy')) $('#ai-import-legacy').onclick = importLegacy;
    $('#ai-draft-select').onchange = event => { capture();state.activeId=event.target.value;solvedRecord=null;tab='english';localResult=null;trace=[];diagnosticLine=null;save();render(); };
    $('#ai-open-solved').onclick = async () => { const selected=$('#ai-solved-select').value; if (!selected) { showMessage('先选择一条已保存的答案。'); return; } try { solvedRecord=await api(`/api/ai/solved/${encodeURIComponent(selected)}`);diagnosticLine=null;render(); } catch(error) { showMessage(error.message,'error'); } };
    const start=$('#ai-start'); if (start) start.onclick = () => { capture();const draft=active();if (!draft.englishPrompt.trim()) { showMessage('请先粘贴英文题干。','error');$('#ai-english-input').focus();return; }draft.locked=true;draft.aiAssisted=false;draft.files=defaultFiles(draft.language,draft.initialCode,draft.initialTestCode);draft.activeFile=0;draft.answerCode=draft.files[0].content;save();tab='english';render();$('#ai-code-editor')?.focus(); };
    const language=$('#ai-language'); if (language) language.onchange = () => { capture();const draft=active();draft.mode=validMode(draft.language,draft.mode);render(); };
    const mode=$('#ai-mode'); if (mode) mode.onchange = () => { capture();render(); };
    for (const selector of ['#ai-english-input','#ai-original-input','#ai-original-test','#ai-code-editor','#ai-input','#ai-expected','#ai-setup-sql','#ai-compare']) {
      const element=$(selector); if (element) element.addEventListener('input',() => { capture();updateLines();if(selector==='#ai-code-editor')updateCompletions(); });
    }
    document.querySelectorAll('[data-ai-file]').forEach(button => button.onclick = event => {
      if (event.target.closest('[data-ai-close]')) return;
      switchFile(Number(button.dataset.aiFile));
    });
    document.querySelectorAll('[data-ai-close]').forEach(button => button.onclick = event => {
      event.preventDefault();event.stopPropagation();closeFile(Number(button.dataset.aiClose));
    });
    if ($('#ai-add-file')) $('#ai-add-file').onclick = () => addFile();
    const editor=$('#ai-code-editor'); if (editor) {
      if (typeof ResizeObserver !== 'undefined') { editorResizeObserver=new ResizeObserver(syncHighlight);editorResizeObserver.observe(editor); }
      editor.addEventListener('scroll',()=> { syncHighlight();positionCompletions(); });
      editor.addEventListener('click',updateCompletions);
      editor.addEventListener('keyup',event=>{if(!['ArrowDown','ArrowUp','Escape'].includes(event.key))updateCompletions();});
      editor.addEventListener('keydown',editorKeydown);
      editor.addEventListener('blur',()=>setTimeout(()=>{if(document.activeElement!==editor)hideCompletions();},100));
    }
    document.querySelectorAll('[data-ai-tab]').forEach(button => button.onclick = () => { capture();tab=button.dataset.aiTab;render(); });
    if ($('#ai-translate')) $('#ai-translate').onclick = () => void translate();
    if ($('#ai-hint')) $('#ai-hint').onclick = () => void hint();
    if ($('#ai-run')) $('#ai-run').onclick = () => void runLocal('run');
    if ($('#ai-trace')) $('#ai-trace').onclick = () => void runLocal('trace');
    if ($('#ai-solve')) $('#ai-solve').onclick = () => void solveProblem();
    if ($('#ai-submit')) $('#ai-submit').onclick = () => void evaluate();
    if ($('#ai-close-record')) $('#ai-close-record').onclick = () => { solvedRecord=null;render(); };
    if ($('#ai-copy-record')) $('#ai-copy-record').onclick = () => { const record=solvedRecord;const language=validLanguage(record.language);const files=recordFiles(record);const draft=newDraft({englishPrompt:text(record.english_prompt,30000),initialCode:text(record.initial_code),initialTestCode:text(record.initial_test_code),answerCode:text(files[0]?.content??record.answer_code),files,activeFile:0,translation:text(record.chinese_translation,30000),language,mode:validMode(language,record.execution_mode),locked:true});state.drafts.unshift(draft);state.activeId=draft.id;solvedRecord=null;diagnosticLine=null;save();render(); };
    window.PyStepCodeGuard?.attachWithToggle($('#ai-code-editor'), $('.ai-editor-actions'));
  }
  async function refreshStatus() {
    try { configured=(await api('/api/ai/status')).configured === true;statusError=false; }
    catch (_) { configured=null;statusError=true; }
    statusLoaded=true;
    if (!document.body.classList.contains('ai-workbench')) return;
    if ($('#ai-message')) showMessage(statusError?'无法检查 DeepSeek 配置，请检查本地服务。':configured?'DeepSeek 已配置，可翻译、获取提示和提交审阅。':'DeepSeek 密钥尚未配置；本地运行仍可使用。',statusError?'error':'info');
    const status=$('.workbench-statusbar span:last-child'); if(status) status.textContent=`DeepSeek ${statusError?'状态未知':configured?'密钥已配置':'尚未配置'} · ${languages[active().language]} · ${active().files.length} 个文件`;
  }
  async function refreshSolved() {
    if(solvedLoading){solvedRefreshQueued=true;return;}
    solvedLoading=true;
    try { const body=await api('/api/ai/solved');solvedItems=Array.isArray(body.items)?body.items:[];solvedLoaded=true;window.PyStepAdventure?.syncAi(solvedItems);const select=$('#ai-solved-select');if(select) select.innerHTML=`<option value="">已保存的答案（${solvedItems.length}）</option>${solvedItems.map(item=>`<option value="${esc(item.id)}">${esc(item.title||item.id)}</option>`).join('')}`;if($('#ai-open-solved'))$('#ai-open-solved').disabled=!solvedItems.length; }
    catch (_) { /* Keep drafts usable if the archive is temporarily unavailable. */ }
    finally { solvedLoading=false;if(solvedRefreshQueued){solvedRefreshQueued=false;void refreshSolved();} }
  }
  async function aiAction(action, payload) {
    if (busy) return null;
    if (configured===false) { showMessage('DeepSeek 密钥尚未配置，请先在本机完成配置。','error');return null; }
    busy=true;showMessage('DeepSeek 正在处理，请稍候…');
    document.querySelectorAll('#ai-translate,#ai-hint,#ai-submit,#ai-solve').forEach(button=>button.disabled=true);
    try { const result=await post(`/api/ai/${action}`,payload);showMessage('DeepSeek 已返回结果。','success');return result; }
    catch(error){showMessage(error.message,'error');return null;}
    finally{busy=false;document.querySelectorAll('#ai-translate,#ai-hint,#ai-submit,#ai-solve').forEach(button=>button.disabled=false);}
  }
  async function translate() {
    capture();const draft=active();const result=await aiAction('translate',{english_prompt:draft.englishPrompt,initial_code:draft.initialCode,language:draft.language});
    if(!result)return;draft.translation=text(result.translation,30000);save();if(active().id===draft.id&&!solvedRecord){tab='translation';render();}
  }
  async function hint() {
    capture();const draft=active();const result=await aiAction('hint',{english_prompt:draft.englishPrompt,translation:draft.translation,initial_code:draft.initialCode,answer_code:draft.answerCode,language:draft.language,level:Math.min(3,draft.hints.length+1)});
    if(!result)return;draft.hints.push(text(result.hint,10000));save();if(active().id===draft.id&&!solvedRecord){tab='hints';render();}
  }
  async function evaluate() {
    capture();const draft=active();const solution=mainFile(draft).content;if(!solution.trim()){showMessage('请先写下答案代码。','error');return;}
    const answerSnapshot=solution, filesSnapshot=fileSignature(draft), test=testFile(draft);
    const result=await aiAction('evaluate',{english_prompt:draft.englishPrompt,translation:draft.translation,initial_code:draft.initialCode,initial_test_code:draft.initialTestCode,answer_code:answerSnapshot,test_code:test?test.content:'',files:draft.files.map(file=>({name:file.name,content:file.content})),language:draft.language,execution_mode:draft.mode});
    if(!result)return;
    if(result.verdict==='correct') window.dispatchEvent(new CustomEvent('pystep:play-event',{detail:{kind:'solve'}}));
    window.PyStepAdventure?.recordAi({id:result.saved_id||draft.id,verdict:result.verdict});
    if(result.verdict==='correct'&&result.saved_id)void refreshSolved();
    draft.translation=text(result.translation||draft.translation,30000);
    if(fileSignature(draft)!==filesSnapshot){save();if(active().id===draft.id&&!solvedRecord)showMessage('DeepSeek 审阅的是提交时的文件；当前代码已修改，请重新提交。','info');return;}
    draft.evaluation=result;
    draft.savedId=result.verdict==='correct'&&result.saved_id?String(result.saved_id):null;
    if(draft.savedId)celebrateId=draft.savedId;
    save();if(active().id===draft.id&&!solvedRecord)render();
    if(celebrateId)setTimeout(()=>{celebrateId=null;},900);
  }
  async function solveProblem() {
    capture();
    const draft = active();
    if (!draft.locked) { showMessage('请先录入题目并开始写答案。','error'); return; }
    if (!draft.englishPrompt.trim()) { showMessage('请先粘贴英文题干。','error'); return; }
    const target = mainFile(draft);
    if (target.content.trim() && !window.confirm(`用 AI 生成的答案覆盖 ${target.name} 的当前内容？`)) return;
    const draftId = draft.id, before = target.content;
    const result = await aiAction('solve', {
      english_prompt: draft.englishPrompt, translation: draft.translation,
      initial_code: draft.initialCode, current_code: before,
      language: draft.language, execution_mode: draft.mode, solution_file: target.name
    });
    if (!result) return;
    if (active().id !== draftId) { showMessage('AI 答案已返回，但当前已切换到其他草稿，未写入。','info'); return; }
    if (target.content !== before && !window.confirm('等待期间代码已修改，仍要用 AI 答案覆盖吗？')) return;
    const code = text(result.code, 64000);
    if (!code.trim()) { showMessage('AI 没有返回可用的代码。','error'); return; }
    target.content = code;
    draft.answerCode = code;
    draft.activeFile = 0;
    draft.aiAssisted = true;
    draft.evaluation = null;
    draft.savedId = null;
    localResult = `<div class="ai-local-heading pass">AI 已把答案填入 ${esc(target.name)}</div>${result.explanation?`<p>${esc(result.explanation)}</p>`:''}<p class="ai-advisory">这是 AI 生成的完整答案；建议先读懂，再清空后自己重写一遍。</p>`;
    trace = [];
    diagnosticLine = null;
    save();
    render();
    showMessage(`AI 答案已填入 ${target.name}，可以直接运行或提交。`, 'success');
    $('#ai-code-editor')?.focus();
  }
  function renderLocalResult(result, executionMode) {
    const item=result.cases?.[0]||{};const status={executed:'本地运行完成',matched:'与你填写的预期一致',mismatch:'与你填写的预期不一致',syntax_error:'语法错误',runtime_error:'运行错误',timeout:'超时',missing_dependency:'缺少运行环境'}[result.status]||result.status;
    const error=result.error||item.error;const actual=executionMode==='stdin'?String(item.actual??item.stdout??''):pretty(item.actual);
    return `<div class="ai-local-heading ${['executed','matched'].includes(result.status)?'pass':'fail'}">${esc(status)}</div>${error?`<pre class="ai-error">${esc(error.type||'错误')}${error.line?` · 第 ${Number(error.line)} 行`:''}\n${esc(error.message||'')}</pre>`:''}<div class="ai-output"><strong>实际结果</strong><pre>${esc(actual)}</pre></div>${item.stderr?`<div class="ai-output"><strong>标准错误</strong><pre>${esc(item.stderr)}</pre></div>`:''}${item.stdout&&executionMode!=='stdin'?`<div class="ai-output"><strong>调试输出</strong><pre>${esc(item.stdout)}</pre></div>`:''}<small>仅与自填测试比较；不能代替题目原站的判定。</small>`;
  }
  function renderFilesResult(result) {
    const status={executed:'本地运行完成',matched:'与你填写的预期一致',mismatch:'与你填写的预期不一致',test_failed:'测试未通过',syntax_error:'语法错误',runtime_error:'运行错误',timeout:'超时',missing_dependency:'缺少运行环境',output_limit:'输出过多'}[result.status]||result.status;
    const error=result.error;
    const stdout=String(result.stdout??'');
    const stderr=String(result.stderr??'');
    return `<div class="ai-local-heading ${['executed','matched'].includes(result.status)?'pass':'fail'}">${esc(status)} · 退出码 ${esc(result.exit_code ?? 0)}</div>${error?`<pre class="ai-error">${esc(error.type||'错误')}${error.file?` · ${esc(error.file)}`:''}${error.line?` · 第 ${Number(error.line)} 行`:''}\n${esc(error.message||'')}</pre>`:''}<div class="ai-output"><strong>标准输出</strong><pre>${esc(stdout||'（没有输出）')}</pre></div>${stderr?`<div class="ai-output"><strong>标准错误</strong><pre>${esc(stderr)}</pre></div>`:''}<small>执行入口 ${esc(result.entry||'')}；仅与自填预期比较，不能代替题目原站的判定。</small>`;
  }
  function applyDiagnostic(fileName, rawLine) {
    const draft=active();
    const index=draft.files.findIndex(file=>file.name===fileName);
    const target=index>=0?draft.files[index]:activeFile(draft);
    const line=Number(rawLine);
    const sourceLines=target.content.split('\n').length;
    diagnosticLine=Number.isInteger(line)&&line>=1&&line<=sourceLines?line:null;
    if(index>=0&&index!==draft.activeFile){draft.activeFile=index;save();render();}
    else updateLines();
  }
  async function runProject(draft) {
    const test=testFile(draft);
    const request={language:draft.language,files:draft.files.map(file=>({name:file.name,content:file.content})),entry:test.name,stdin:draft.input};
    if(draft.compare&&!usesPytest(draft))request.expected=draft.expected;
    const draftId=draft.id, snapshot=fileSignature(draft), testSnapshot={input:draft.input,expected:draft.expected,compare:draft.compare};
    showMessage(`正在本机运行 ${test.name}…`);
    try {
      const result=await post('/api/scratchpad/files',request);
      window.dispatchEvent(new CustomEvent('pystep:play-event',{detail:{kind:'run'}}));
      if(active().id!==draftId||solvedRecord)return;
      if(fileSignature(draft)!==snapshot||Object.entries(testSnapshot).some(([key,value])=>draft[key]!==value)){showMessage('代码或测试条件已修改，请重新运行。');return;}
      localResult=renderFilesResult(result);
      if($('#ai-local-result'))$('#ai-local-result').innerHTML=localResult;
      applyDiagnostic(result.error?.file,result.error?.line);
      trace=[];
      showMessage('本地运行结束。','success');
    } catch(error){if(active().id===draftId&&!solvedRecord)showMessage(error.message,'error');}
  }
  async function runLocal(mode) {
    capture();const draft=active();const solution=mainFile(draft).content;if(!solution.trim()){showMessage('请先输入代码。','error');return;}
    if(capabilities[draft.language]?.available===false){showMessage(capabilities[draft.language].reason||'本地运行环境不可用。','error');return;}
    if(mode!=='trace'&&hasTestCode(draft)&&['python','javascript','typescript'].includes(draft.language)){await runProject(draft);return;}
    const request={language:draft.language,execution_mode:draft.mode,code:solution,mode};
    if(draft.mode==='stdin')request.stdin=draft.input;
    else if(draft.language==='sql')request.args=[];
    else {try{request.args=JSON.parse(draft.input||'[]');if(!Array.isArray(request.args))throw new Error();}catch(_){showMessage('函数参数必须是 JSON 数组，例如 [2]。','error');return;}}
    if(draft.language==='sql'&&draft.setupSql.trim())request.setup_sql=draft.setupSql;
    if(draft.compare){if(draft.mode==='stdin')request.expected=draft.expected;else{try{request.expected=JSON.parse(draft.expected);}catch(_){showMessage('预期结果需要合法 JSON。','error');return;}}}
    const draftId=draft.id, answerSnapshot=solution;
    const testSnapshot={input:draft.input,expected:draft.expected,compare:draft.compare,setupSql:draft.setupSql};
    showMessage('正在本机运行代码…');
    try {const result=await post('/api/scratchpad',request);window.dispatchEvent(new CustomEvent('pystep:play-event',{detail:{kind:'run'}}));if(active().id!==draftId||solvedRecord)return;if(mainFile(draft).content!==answerSnapshot||Object.entries(testSnapshot).some(([key,value])=>draft[key]!==value)){showMessage('代码或测试条件已修改，请重新运行。');return;}localResult=renderLocalResult(result,draft.mode);if($('#ai-local-result'))$('#ai-local-result').innerHTML=localResult;const rawLine=(result.error||result.cases?.[0]?.error)?.line;const sourceLines=solution.split('\n').length;diagnosticLine=Number.isInteger(rawLine)&&rawLine>=1&&rawLine<=sourceLines?rawLine:null;updateLines();trace=Array.isArray(result.cases?.[0]?.trace)?result.cases[0].trace:[];traceIndex=0;if(mode==='trace'&&trace.length)renderTrace();showMessage('本地运行结束。','success');}
    catch(error){if(active().id===draftId&&!solvedRecord)showMessage(error.message,'error');}
  }
  function renderTrace() {
    if(!trace.length||!$('#ai-local-result'))return;const step=trace[traceIndex];const values=Object.entries(step.locals||{}).map(([key,value])=>`<span>${esc(key)} = ${esc(value)}</span>`).join('');
    $('#ai-local-result').insertAdjacentHTML('beforeend',`<div class="ai-trace"><strong>逐步观察 ${traceIndex+1}/${trace.length} · 第 ${esc(step.line)} 行</strong><div>${values||'暂无局部变量'}</div><button class="button small" id="ai-trace-prev" ${traceIndex===0?'disabled':''}>← 上一步</button><button class="button small" id="ai-trace-next" ${traceIndex===trace.length-1?'disabled':''}>下一步 →</button></div>`);
    $('#ai-trace-prev').onclick=()=>{traceIndex--;$('#ai-local-result').innerHTML=localResult;renderTrace();};$('#ai-trace-next').onclick=()=>{traceIndex++;$('#ai-local-result').innerHTML=localResult;renderTrace();};
  }
  function setCapabilities(meta) { capabilities=meta?.scratchpad_languages&&typeof meta.scratchpad_languages==='object'?meta.scratchpad_languages:{}; }
  window.AiWorkbench={render,setCapabilities};
})();
