/* My question bank: local AI-saved problems organized into note-like folders. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const PENDING_RECORD_KEY = 'pystep.open-ai-record';
  let data = null;
  let activeFolder = 'all';
  let search = '';
  let onlyUnsorted = false;
  let busy = false;
  let statusText = '';

  async function api(path, options = {}) {
    const response = await fetch(path, {headers:{'Content-Type':'application/json'}, ...options});
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || '请求失败，请稍后重试。');
    return body;
  }
  async function load(showError = true) {
    try {
      data = await api('/api/mybank');
      renderPage();
    } catch (error) {
      if (showError) statusText = error.message;
      renderPage();
    }
  }
  function folderById(id) {
    return data?.folders?.find(folder => folder.id === id);
  }
  function filteredItems() {
    if (!data) return [];
    const term = search.trim().toLocaleLowerCase();
    return data.items.filter(item => {
      if (activeFolder === 'unsorted' && item.folder_id !== 'unsorted') return false;
      if (activeFolder !== 'all' && activeFolder !== 'unsorted' && item.folder_id !== activeFolder) return false;
      if (onlyUnsorted && item.folder_id !== 'unsorted') return false;
      if (!term) return true;
      return `${item.title} ${item.preview} ${item.summary} ${(item.tags || []).join(' ')} ${item.language}`.toLocaleLowerCase().includes(term);
    });
  }
  function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN', {month:'numeric',day:'numeric'});
  }
  function itemHtml(item) {
    const folder = folderById(item.folder_id);
    const tags = (item.tags || []).map(tag => `<span class="bank-tag">${esc(tag)}</span>`).join('');
    const difficulty = item.difficulty ? `<span class="bank-difficulty">${esc(item.difficulty)}</span>` : '';
    return `<article class="bank-item" data-record="${esc(item.id)}"><div class="bank-item-head"><h3>${esc(item.title)}</h3><span class="tag">${esc(item.language || '代码')}</span>${difficulty}</div><p class="bank-item-copy">${esc(item.summary || item.preview || '还没有摘要，运行「AI 自动整理」后会生成主题、标签和摘要。')}</p>${tags ? `<div class="bank-tags">${tags}</div>` : ''}<div class="bank-item-foot"><label class="bank-move">文件夹<select data-bank-move="${esc(item.id)}" aria-label="移动到文件夹">${(data.folders || []).map(folderItem => `<option value="${esc(folderItem.id)}" ${folderItem.id === item.folder_id ? 'selected' : ''}>${esc(folderItem.name)}</option>`).join('')}</select></label><button class="button small" data-bank-open="${esc(item.id)}">打开 →</button><small>${esc(folder?.name || '未整理')} · ${formatDate(item.created_at)}</small></div></article>`;
  }
  function renderItems() {
    const host = $('#bank-items');
    if (!host) return;
    const items = filteredItems();
    host.innerHTML = items.length ? `<div class="bank-item-count">共 ${items.length} 条</div>${items.map(itemHtml).join('')}` : `<div class="panel empty-state"><div class="empty-icon">▤</div><h3>${search || onlyUnsorted ? '没有匹配的题目' : '这个文件夹还是空的'}</h3><p>${search || onlyUnsorted ? '换个关键词，或切换到「全部」。' : '在 AI 工作台通过审阅的题目会自动保存到这里。'}</p><a class="button" href="#ai">去 AI 工作台 →</a></div>`;
    host.querySelectorAll('[data-bank-move]').forEach(select => {
      select.onchange = () => run({action:'move', record_id:select.dataset.bankMove, folder_id:select.value}, '已移动到新的文件夹。');
    });
    host.querySelectorAll('[data-bank-open]').forEach(button => {
      button.onclick = () => openRecord(button.dataset.bankOpen);
    });
  }
  function folderRow(folder, icon) {
    const count = folder.id === 'all' ? data.total : folder.count;
    const active = activeFolder === folder.id;
    const actions = folder.id === 'unsorted' || folder.id === 'all' ? '' : `<span class="bank-folder-actions"><button type="button" data-folder-notebook="${esc(folder.id)}" title="整理成 IPYNB">◫</button><button type="button" data-folder-rename="${esc(folder.id)}" title="重命名文件夹">✎</button><button type="button" data-folder-delete="${esc(folder.id)}" title="删除文件夹（题目会移到未整理）">×</button></span>`;
    return `<div class="bank-folder ${active ? 'active' : ''}" data-bank-folder="${esc(folder.id)}"><span class="bank-folder-icon">${icon}</span><span>${esc(folder.name)}</span><small>${count}</small>${actions}</div>`;
  }
  function renderPage() {
    if (!data) {
      $('#main-content').innerHTML = `<div class="page-heading"><div><div class="eyebrow">MY QUESTION BANK</div><h1>我的题库</h1><p>${esc(statusText || '正在读取本地题库…')}</p></div></div><div class="panel bank-loading">${statusText ? '读取失败，请检查本地服务或 AI 数据目录。' : '加载中…'}</div>`;
      return;
    }
    const customFolders = (data.folders || []).filter(folder => folder.id !== 'unsorted');
    const allFolder = {id:'all', name:'全部题目', count:data.total};
    const unsorted = (data.folders || []).find(folder => folder.id === 'unsorted') || {id:'unsorted',name:'未整理',count:data.unsorted};
    $('#main-content').innerHTML = `<div class="page-heading"><div><div class="eyebrow">MY QUESTION BANK</div><h1>我的题库</h1><p>AI 保存的题目会进入这里。用文件夹像笔记一样整理；AI 会自动归类、打标签并生成摘要。</p></div><div class="bank-heading-actions"><a class="button" href="#ai">去 AI 工作台 ↗</a><a class="button" href="#notebook">知识点 → IPYNB</a><button class="button" id="bank-open-folder">打开源码文件夹</button><button class="button primary" id="bank-organize" ${busy ? 'disabled' : ''}>${busy ? 'AI 正在整理…' : '✦ AI 自动整理'}</button></div></div><section class="bank-stats"><article class="stat-card"><span class="stat-label">保存题目</span><strong class="stat-number">${data.total}</strong><small>题库无数量上限</small></article><article class="stat-card"><span class="stat-label">主题文件夹</span><strong class="stat-number">${customFolders.length}</strong><small>可手动创建 / 重命名</small></article><article class="stat-card"><span class="stat-label">待整理</span><strong class="stat-number">${data.unsorted}</strong><small>AI 或手动归类</small></article><article class="stat-card"><span class="stat-label">已整理</span><strong class="stat-number">${data.organized}</strong><small>标签 / 摘要 / 难度</small></article></section><div class="bank-layout"><aside class="bank-sidebar panel" aria-label="题库文件夹"><div class="bank-sidebar-head"><span>文件夹</span><small>${data.total} 条</small></div><div class="bank-folder-list">${folderRow(allFolder, '▤')}${folderRow(unsorted, '◌')}${customFolders.map(folder => folderRow(folder, '▸')).join('')}</div><form class="bank-new-folder" id="bank-folder-form"><input id="bank-folder-name" class="field" maxlength="24" placeholder="新建笔记文件夹…" aria-label="新文件夹名称"><button class="button small" type="submit">新建</button></form></aside><section class="bank-main"><div class="bank-toolbar"><label class="search-wrap"><span aria-hidden="true">⌕</span><input id="bank-search" class="field" type="search" placeholder="搜索标题、标签、摘要…" aria-label="搜索我的题库" value="${esc(search)}"></label><label class="bank-check"><input type="checkbox" id="bank-only-unsorted" ${onlyUnsorted ? 'checked' : ''}>只看未整理</label></div>${statusText ? `<p class="bank-status">${esc(statusText)}</p>` : ''}<div id="bank-items"></div></section></div>`;
    $('#bank-search').oninput = event => { search = event.target.value; renderItems(); };
    $('#bank-only-unsorted').onchange = event => { onlyUnsorted = event.target.checked; renderItems(); };
    $('#bank-organize').onclick = organize;
    $('#bank-open-folder').onclick = openFolder;
    $('#bank-folder-form').onsubmit = event => {
      event.preventDefault();
      const input = $('#bank-folder-name');
      const name = input.value.trim();
      if (!name) return;
      run({action:'create_folder', name}, '文件夹已创建。').then(() => { if (input.isConnected) input.value = ''; });
    };
    document.querySelectorAll('[data-bank-folder]').forEach(row => {
      row.onclick = event => {
        if (event.target.closest('button')) return;
        activeFolder = row.dataset.bankFolder;
        renderPage();
      };
    });
    document.querySelectorAll('[data-folder-notebook]').forEach(button => {
      button.onclick = event => {
        event.stopPropagation();
        location.hash = `#notebook?folder=${encodeURIComponent(button.dataset.folderNotebook)}`;
      };
    });
    document.querySelectorAll('[data-folder-rename]').forEach(button => {
      button.onclick = event => {
        event.stopPropagation();
        const folder = folderById(button.dataset.folderRename);
        const name = window.prompt('重命名文件夹：', folder?.name || '');
        if (name && name.trim() && name.trim() !== folder?.name) run({action:'rename_folder', id:button.dataset.folderRename, name:name.trim()}, '文件夹已重命名。');
      };
    });
    document.querySelectorAll('[data-folder-delete]').forEach(button => {
      button.onclick = event => {
        event.stopPropagation();
        const folder = folderById(button.dataset.folderDelete);
        if (window.confirm(`删除文件夹「${folder?.name || ''}」？里面的题目不会删除，会回到「未整理」。`)) run({action:'delete_folder', id:button.dataset.folderDelete}, '文件夹已删除，题目已回到未整理。');
      };
    });
    renderItems();
  }
  async function refreshBank(result) {
    if (result?.bank) data = result.bank;
    else await load(false);
    if ($('#main-content')?.querySelector('.bank-layout')) renderPage();
  }
  async function run(payload, success) {
    try {
      statusText = '';
      const result = await api('/api/mybank', {method:'POST', body:JSON.stringify(payload)});
      if (payload.action === 'delete_folder' && activeFolder === payload.id) activeFolder = 'all';
      await refreshBank(result);
      statusText = success;
      renderPage();
      window.PyStepNotify?.(success);
    } catch (error) {
      statusText = error.message;
      renderPage();
      window.PyStepNotify?.(error.message);
    }
  }
  async function openFolder() {
    try {
      const result = await api('/api/mybank', {method:'POST', body:JSON.stringify({action:'open_folder'})});
      statusText = `已在资源管理器中打开：${result.path}`;
      renderPage();
    } catch (error) {
      statusText = error.message;
      renderPage();
      window.PyStepNotify?.(error.message);
    }
  }
  async function organize() {
    if (busy) return;
    busy = true;
    statusText = '正在让 DeepSeek 按主题整理题目，题目多时会分批处理…';
    renderPage();
    try {
      const result = await api('/api/ai/organize', {method:'POST', body:'{}'});
      data = result.bank;
      statusText = `已整理 ${result.organized} / ${result.total} 条题目。`;
      window.PyStepNotify?.(statusText);
    } catch (error) {
      statusText = error.message.includes('密钥') ? '需要先在 deepseek_service 里配置 API 密钥，才能使用 AI 自动整理。' : error.message;
    } finally {
      busy = false;
      renderPage();
    }
  }
  function openRecord(id) {
    try { sessionStorage.setItem(PENDING_RECORD_KEY, id); } catch (_) { /* still navigate */ }
    location.hash = '#ai';
  }
  window.PyStepBank = Object.freeze({ render: load, refresh: load });
})();
