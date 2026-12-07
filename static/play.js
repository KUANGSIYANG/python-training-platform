/* Daily quests, quiz mini-game, achievements and reward animations. */
(() => {
  'use strict';
  const KEY = 'pystep.play.v1';
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  };
  const clampInt = (value, min, max) => Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : min;
  const validDay = value => typeof value === 'string' && DAY.test(value);

  const QUESTS = [
    {id:'solve', icon:'✓', title:'完成 1 道题', desc:'原有题库提交通过，或 AI 审阅通过', href:'#problems', cta:'去做一题'},
    {id:'run', icon:'▷', title:'运行 1 次代码', desc:'在任意工作台点一次运行', href:'#ai', cta:'去运行'},
    {id:'ask', icon:'?', title:'问 AI 一个问题', desc:'用左下角提问箱问一个真实问题', href:'#ai', cta:'去提问'}
  ];

  const EGGS = [
    {id:'konami', symbol:'🐉', title:'龙之祝福', desc:'在页面上输入 ↑↑↓↓←→←→BA', xp:30},
    {id:'name', symbol:'✧', title:'名字的魔法', desc:'在页面上敲出 pystep', xp:20},
    {id:'star', symbol:'★', title:'星辰低语', desc:'点一下首页角落里的小星星', xp:20}
  ];

  const QUIZ_BANK = [
    {q:'Python 中哪个类型是可变的？', options:['list','tuple','str','int'], answer:0, explain:'list 可以增删改元素；tuple、str、int 都是不可变类型。'},
    {q:'range(3) 会产生哪些值？', options:['0, 1, 2','1, 2, 3','0, 1, 2, 3','1, 2'], answer:0, explain:'range 从 0 开始，到 3 之前结束，不包含 3。'},
    {q:'要比较两个列表的内容是否相等，应该用？', options:['==','is','=','cmp'], answer:0, explain:'== 比较值，is 比较是否是同一个对象。'},
    {q:'用 d[key] 访问字典中不存在的键会怎样？', options:['抛出 KeyError','返回 None','返回 0','自动创建该键'], answer:0, explain:'d[key] 找不到键会抛 KeyError；d.get(key) 才会返回 None。'},
    {q:'try / except 的主要用途是？', options:['捕获并处理异常','定义函数','创建循环','导入模块'], answer:0, explain:'它让程序在出错时走另一条处理路径，而不是直接崩溃。'},
    {q:'10 // 3 的结果是？', options:['3','3.33','4','1'], answer:0, explain:'// 是向下取整的整除，10 // 3 等于 3。'},
    {q:'二分搜索的时间复杂度是？', options:['O(log n)','O(n)','O(n log n)','O(1)'], answer:0, explain:'每次把搜索范围减半，所以是对数复杂度。'},
    {q:'栈（stack）取出元素的顺序是？', options:['后进先出','先进先出','随机取出','按大小取出'], answer:0, explain:'栈是 LIFO，最后压入的元素最先弹出。'},
    {q:'广度优先搜索（BFS）通常使用什么数据结构？', options:['队列','栈','堆','哈希表'], answer:0, explain:'BFS 按层扩展，用队列保存待访问节点。'},
    {q:'哈希表平均情况下的查找复杂度是？', options:['O(1)','O(log n)','O(n)','O(n^2)'], answer:0, explain:'哈希表平均能常数时间定位；极端冲突时才会退化。'},
    {q:'SQL 中过滤分组后的结果应该用？', options:['HAVING','WHERE','ORDER BY','LIMIT'], answer:0, explain:'WHERE 在分组前过滤行，HAVING 在 GROUP BY 之后过滤组。'},
    {q:'SQL 中保留左表全部行的连接是？', options:['LEFT JOIN','INNER JOIN','CROSS JOIN','RIGHT JOIN'], answer:0, explain:'LEFT JOIN 即使右表没有匹配，也会保留左表行。'},
    {q:'JavaScript 的 === 表示？', options:['严格相等，不做类型转换','只比较值','赋值','比较引用地址'], answer:0, explain:'=== 要求类型和值都相等，== 才会做隐式类型转换。'},
    {q:'JavaScript 中 const 声明的变量？', options:['不能重新赋值绑定','完全不可变','只能保存数字','在函数内无效'], answer:0, explain:'const 固定绑定，但对象内部属性仍可能被修改。'},
    {q:'[1, 2, 3].map(x => x * 2) 返回？', options:['新数组 [2, 4, 6]','原数组被修改','undefined','数字 6'], answer:0, explain:'map 返回一个由回调结果组成的新数组。'},
    {q:'Python 的 enumerate 会返回？', options:['索引和值','只有值','只有索引','排序后的结果'], answer:0, explain:'enumerate 常在循环中同时拿到位置和元素。'},
    {q:'递归函数必须有？', options:['终止条件','循环','全局变量','类定义'], answer:0, explain:'没有终止条件的递归会一直调用下去，最终栈溢出。'},
    {q:'两层各执行 n 次的嵌套循环，复杂度通常是？', options:['O(n^2)','O(n)','O(log n)','O(2n)'], answer:0, explain:'外层 n 次、内层 n 次，总共 n × n 次操作。'},
    {q:'SQL 的 COUNT(*) 统计的是？', options:['行数','列数','表数','去重后的值'], answer:0, explain:'COUNT(*) 统计结果行数；COUNT(column) 会忽略 NULL。'},
    {q:'Python 的 pass 语句作用是？', options:['占位，什么也不做','跳过本次循环','退出函数','抛出异常'], answer:0, explain:'pass 是语法占位符，常用于先搭结构、稍后补实现。'},
    {q:'[x*x for x in range(3)] 的结果是？', options:['[0, 1, 4]','[1, 4, 9]','[0, 1, 2]','[1, 2, 3]'], answer:0, explain:'range(3) 是 0、1、2，平方后得到 0、1、4。'},
    {q:'Python 集合（set）的特点是？', options:['元素不重复','元素有序','可以用下标访问','只能保存数字'], answer:0, explain:'set 会自动去重，主要用于成员判断和集合运算。'},
    {q:'sorted([3, 1, 2], reverse=True) 的结果是？', options:['[3, 2, 1]','[1, 2, 3]','原列表不变但返回 None','[3, 1, 2]'], answer:0, explain:'sorted 返回新的降序列表，不修改原列表。'},
    {q:'Python 中 None 的类型是？', options:['NoneType','null','bool','int'], answer:0, explain:'None 是 NoneType 的唯一实例，常表示“还没有值”。'}
  ];

  const CONFETTI_COLORS = ['#f4d994','#c6974d','#7fc6aa','#a8d4f0','#e8b889','#c6a3ea','#f0cf85'];

  function blank() {
    return {version:1, day:today(), quests:{solve:false,run:false,ask:false}, chest:false,
      quizDay:today(), quizBest:0, quizBestToday:0, quizRewarded:false, quizPlays:0,
      chests:0, quizPerfect:0, eggs:{konami:false,name:false,star:false}};
  }
  function load() {
    const fallback = blank();
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!raw || raw.version !== 1) return fallback;
      const state = blank();
      state.day = validDay(raw.day) ? raw.day : today();
      const quests = raw.quests && typeof raw.quests === 'object' ? raw.quests : {};
      state.quests = {solve:quests.solve === true, run:quests.run === true, ask:quests.ask === true};
      state.chest = raw.chest === true;
      state.quizDay = validDay(raw.quizDay) ? raw.quizDay : today();
      state.quizBest = clampInt(raw.quizBest, 0, 5);
      state.quizBestToday = clampInt(raw.quizBestToday, 0, 5);
      state.quizRewarded = raw.quizRewarded === true;
      state.quizPlays = clampInt(raw.quizPlays, 0, 100000);
      state.chests = clampInt(raw.chests, 0, 100000);
      state.quizPerfect = clampInt(raw.quizPerfect, 0, 100000);
      const eggs = raw.eggs && typeof raw.eggs === 'object' ? raw.eggs : {};
      state.eggs = {konami:eggs.konami === true, name:eggs.name === true, star:eggs.star === true};
      if (state.day !== today()) {
        state.day = today();
        state.quests = {solve:false, run:false, ask:false};
        state.chest = false;
      }
      if (state.quizDay !== today()) {
        state.quizDay = today();
        state.quizRewarded = false;
        state.quizPlays = 0;
        state.quizBestToday = 0;
      }
      return state;
    } catch (_) {
      return fallback;
    }
  }
  let state = load();
  let activeTab = 'daily';
  let quizSession = null;
  let dialog = null;
  let dialogBody = null;
  let tabButtons = [];
  let notifyTimer;

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch (_) { return false; }
  }
  function ensureToday() {
    const date = today();
    let changed = false;
    if (state.day !== date) {
      state.day = date;
      state.quests = {solve:false, run:false, ask:false};
      state.chest = false;
      changed = true;
    }
    if (state.quizDay !== date) {
      state.quizDay = date;
      state.quizRewarded = false;
      state.quizPlays = 0;
      state.quizBestToday = 0;
      quizSession = null;
      changed = true;
    }
    if (changed) persist();
    return changed;
  }
  function notify(message) {
    if (window.PyStepNotify) return window.PyStepNotify(message);
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => toast.classList.remove('visible'), 3500);
  }
  const questDone = id => state.quests[id] === true;
  const doneCount = () => QUESTS.filter(quest => questDone(quest.id)).length;
  const allDone = () => QUESTS.every(quest => questDone(quest.id));

  function updateBadge() {
    const trigger = $('#play-trigger'), badge = $('#play-badge');
    if (!trigger || !badge) return;
    const done = doneCount();
    badge.textContent = state.chest ? '✓' : `${done}/3`;
    trigger.classList.toggle('ready', done === 3 && !state.chest);
    trigger.title = state.chest ? '今日任务已完成，宝箱已领取'
      : done === 3 ? '三件小事完成，今日宝箱可以领取了'
      : `今日任务 ${done}/3 · 每日奖励`;
  }

  function dailyCardInner() {
    const status = window.PyStepAdventure?.getStatus?.() || {};
    const done = doneCount();
    const questRows = QUESTS.map(quest => {
      const finished = questDone(quest.id);
      const action = quest.id === 'ask'
        ? '<button type="button" class="daily-do" data-play-action="ask">去提问 →</button>'
        : `<a class="daily-do" href="${quest.href}">${quest.cta} →</a>`;
      return `<div class="daily-quest ${finished ? 'done' : ''}"><span class="dq-icon">${finished ? '✓' : quest.icon}</span><div class="dq-copy"><b>${quest.title}</b><small>${quest.desc}</small></div><span class="dq-state">${finished ? '已完成' : action}</span></div>`;
    }).join('');
    let chest;
    if (state.chest) chest = '<button type="button" class="button" disabled>今日宝箱已领取</button>';
    else if (allDone()) chest = '<button type="button" class="button primary chest-button" data-play-action="chest">开启宝箱 · +60 XP</button>';
    else chest = `<button type="button" class="button" disabled>再完成 ${3 - done} 件</button>`;
    return `<div class="daily-card-head"><div><div class="eyebrow">TODAY'S ADVENTURE</div><h2>今天的三件小事</h2><p>不用一次做完所有事，完成这三件就很有成就感。</p></div><div class="daily-streak"><b>${status.dailyStreak || 0}</b><span>连续学习天数</span><small>${status.xp || 0} XP · Lv.${status.level || 0}</small></div></div><div class="daily-quests">${questRows}</div><div class="daily-card-foot"><div class="daily-chest">${chest}<small>任务每天 0 点刷新，奖励只在本机记录。</small></div><div class="daily-links"><button type="button" class="button" data-play-action="quiz">✦ 快问快答 <small>最高 ${state.quizBest}/5</small></button><button type="button" class="button" data-play-action="open">查看全部奖励</button></div></div>`;
  }
  function homeCard() {
    ensureToday();
    return `<section class="daily-card panel" id="daily-card" aria-label="今日任务与奖励">${dailyCardInner()}</section>`;
  }
  const dailyCardInnerHtml = dailyCardInner;

  function refresh() {
    updateBadge();
    const card = $('#daily-card');
    if (card) card.innerHTML = dailyCardInnerHtml();
    if (dialog?.open) renderBody();
  }

  function recordEvent(kind) {
    ensureToday();
    if (!QUESTS.some(quest => quest.id === kind) || questDone(kind)) return;
    state.quests[kind] = true;
    persist();
    const quest = QUESTS.find(item => item.id === kind);
    notify(`✓ 今日任务完成：${quest.title}`);
    refresh();
    if (allDone() && !state.chest) {
      setTimeout(() => {
        if (!state.chest && allDone()) notify('三件小事都完成了，今日宝箱可以开了。');
      }, 900);
      celebrate('small', 14);
    }
  }

  function claimChest() {
    ensureToday();
    if (!allDone() || state.chest) return;
    const reward = window.PyStepAdventure?.grantBonusXp?.({id:`daily-${state.day}`, amount:60});
    if (!reward?.awarded) {
      state.chest = true;
      persist();
      notify('今天的宝箱奖励已经领取过了。');
      refresh();
      return;
    }
    state.chest = true;
    state.chests = Math.min(100000, state.chests + 1);
    persist();
    celebrate('chest', 48);
    refresh();
    notify('今日宝箱已开启：+60 XP');
  }

  function eggsFound() {
    return EGGS.filter(egg => state.eggs[egg.id]).length;
  }
  function allEggs() {
    return EGGS.every(egg => state.eggs[egg.id]);
  }
  function foundEgg(id) {
    ensureToday();
    const egg = EGGS.find(item => item.id === id);
    if (!egg || state.eggs[id]) return false;
    state.eggs[id] = true;
    persist();
    const reward = window.PyStepAdventure?.grantBonusXp?.({id:`egg-${id}`, amount:egg.xp});
    const complete = allEggs();
    const hunter = complete
      ? window.PyStepAdventure?.grantBonusXp?.({id:'egg-hunter', amount:100})
      : null;
    refresh();
    notify(`✦ 发现彩蛋：${egg.title}${reward?.awarded ? ` · +${egg.xp} XP` : ''}${hunter?.awarded ? ' · 彩蛋猎人 +100 XP' : ''}`);
    celebrate('egg', complete ? 60 : 36);
    return true;
  }

  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  function buildQuiz() {
    return shuffle([...QUIZ_BANK]).slice(0, 5).map(item => {
      const options = item.options.map((text, index) => ({text, ok:index === item.answer}));
      shuffle(options);
      return {q:item.q, options:options.map(option => option.text),
        answer:options.findIndex(option => option.ok), explain:item.explain, picked:null};
    });
  }
  function newQuiz() {
    ensureToday();
    quizSession = {questions:buildQuiz(), index:0, score:0, finished:false, rewarded:false, gained:0};
  }
  function startQuiz() {
    newQuiz();
    activeTab = 'quiz';
    ensureDialog();
    renderTabs();
    renderBody();
    if (!dialog.open) dialog.showModal();
  }
  function answerQuiz(index) {
    const session = quizSession;
    if (!session || session.finished) return;
    const question = session.questions[session.index];
    if (!question || question.picked !== null) return;
    question.picked = index;
    if (index === question.answer) session.score += 1;
    refresh();
  }
  function nextQuiz() {
    const session = quizSession;
    if (!session) return;
    if (session.index < session.questions.length - 1) {
      session.index += 1;
      refresh();
      return;
    }
    finishQuiz();
  }
  function finishQuiz() {
    const session = quizSession;
    if (!session || session.finished) return;
    session.finished = true;
    const score = session.score;
    state.quizPlays = Math.min(100000, state.quizPlays + 1);
    state.quizBestToday = Math.max(state.quizBestToday, score);
    state.quizBest = Math.max(state.quizBest, score);
    if (score === 5) state.quizPerfect = Math.min(100000, state.quizPerfect + 1);
    if (!state.quizRewarded && score > 0) {
      const reward = window.PyStepAdventure?.grantBonusXp?.({id:`quiz-${state.day}`, amount:score * 10});
      if (reward?.awarded) {
        session.rewarded = true;
        session.gained = score * 10;
      }
      state.quizRewarded = true;
    }
    persist();
    if (score === 5) celebrate('perfect', 60);
    refresh();
  }

  function achievementList() {
    const status = window.PyStepAdventure?.getStatus?.() || {};
    return [
      {id:'first', icon:'✦', title:'初次冒险', desc:'完成第 1 道题', done:(status.totalClears || 0) >= 1, progress:`${Math.min(status.totalClears || 0, 1)}/1`},
      {id:'ten', icon:'⚔', title:'十题斩', desc:'累计完成 10 道题', done:(status.totalClears || 0) >= 10, progress:`${Math.min(status.totalClears || 0, 10)}/10`},
      {id:'streak', icon:'🔥', title:'三日火苗', desc:'连续学习 3 天', done:(status.dailyStreak || 0) >= 3, progress:`${Math.min(status.dailyStreak || 0, 3)}/3`},
      {id:'quiz', icon:'★', title:'满分学者', desc:'快问快答拿到 5/5', done:state.quizBest >= 5, progress:`${state.quizBest}/5`},
      {id:'chest', icon:'▣', title:'宝箱猎人', desc:'累计开启 3 个每日宝箱', done:state.chests >= 3, progress:`${Math.min(state.chests, 3)}/3`},
      {id:'knight', icon:'♞', title:'骑士之路', desc:'达到 Lv.21 骑士', done:(status.level || 0) >= 21, progress:`Lv.${status.level || 0}/21`},
      ...EGGS.map(egg => ({
        id:`egg-${egg.id}`, icon:state.eggs[egg.id] ? egg.symbol : '✦',
        title:state.eggs[egg.id] ? egg.title : '???',
        desc:state.eggs[egg.id] ? egg.desc : '隐藏彩蛋：留意页面上的小细节',
        done:state.eggs[egg.id], progress:state.eggs[egg.id] ? '已发现' : '0/1'
      })),
      {id:'egg-hunter', icon:'☀', title:'彩蛋猎人', desc:'发现全部 3 个隐藏彩蛋', done:allEggs(), progress:`${eggsFound()}/3`}
    ];
  }

  function renderQuestRows() {
    return QUESTS.map(quest => {
      const finished = questDone(quest.id);
      return `<div class="daily-quest ${finished ? 'done' : ''}"><span class="dq-icon">${finished ? '✓' : quest.icon}</span><div class="dq-copy"><b>${quest.title}</b><small>${quest.desc}</small></div><span class="dq-state">${finished ? '已完成' : '待完成'}</span></div>`;
    }).join('');
  }

  function renderDaily() {
    const status = window.PyStepAdventure?.getStatus?.() || {};
    return `<div class="play-card daily-card"><div class="daily-card-head"><div><div class="eyebrow">TODAY'S ADVENTURE</div><h2>今天的三件小事</h2><p>完成三件小事，开启今日宝箱。任务每天 0 点刷新。</p></div><div class="daily-streak"><b>${status.dailyStreak || 0}</b><span>连续学习天数</span><small>${status.xp || 0} XP · Lv.${status.level || 0}</small></div></div><div class="daily-quests">${renderQuestRows()}</div><div class="daily-card-foot"><div class="daily-chest">${state.chest
      ? '<button class="button" disabled>今日宝箱已领取</button>'
      : allDone() ? '<button class="button primary chest-button" data-play-action="chest">开启宝箱 · +60 XP</button>'
      : `<button class="button" disabled>再完成 ${3 - doneCount()} 件</button>`}<small>今日任务 ${doneCount()}/3 · 答题最高 ${state.quizBest}/5</small></div><div class="daily-links"><button class="button" data-play-action="quiz">✦ 快问快答</button><button class="button" data-play-action="open" data-tab="achievements">查看成就</button></div></div></div>`;
  }

  function renderQuiz() {
    if (!quizSession) {
      return `<div class="quiz-intro"><div class="quiz-art">?</div><h3>快问快答</h3><p>5 道编程小题。答对 1 题得 10 XP，每天第一次完成有效；之后可以继续练习。</p><div class="quiz-meta">今日最好 ${state.quizBestToday}/5 · 历史最好 ${state.quizBest}/5</div><button class="button primary" data-play-action="quiz-start">开始答题</button></div>`;
    }
    const session = quizSession;
    if (session.finished) {
      const perfect = session.score === 5;
      const rewardText = session.rewarded ? `今天获得 ${session.gained} XP。`
        : session.score === 0 ? '这次没有答对，不计奖励，再来一次吧。'
        : '今天已经领取过答题奖励，这次是练习。';
      return `<div class="quiz-result"><div class="quiz-score ${perfect ? 'perfect' : ''}">${session.score}<small>/5</small></div><h3>${perfect ? '满分，漂亮！' : session.score >= 3 ? '不错，继续保持。' : '没关系，再来一次。'}</h3><p>${rewardText}</p><div class="quiz-actions"><button class="button primary" data-play-action="quiz-restart">再玩一次</button><button class="button" data-play-action="open" data-tab="daily">回到今日任务</button></div></div>`;
    }
    const question = session.questions[session.index];
    const dots = session.questions.map((_, index) => `<span class="quiz-dot ${index < session.index ? 'done' : ''} ${index === session.index ? 'current' : ''}"></span>`).join('');
    const options = question.options.map((text, index) => {
      let cls = '';
      if (question.picked !== null) {
        if (index === question.answer) cls = 'correct';
        else if (index === question.picked) cls = 'wrong';
        else cls = 'muted';
      }
      return `<button type="button" class="quiz-option ${cls}" data-play-action="quiz-answer" data-index="${index}" ${question.picked !== null ? 'disabled' : ''}><span>${String.fromCharCode(65 + index)}</span>${esc(text)}</button>`;
    }).join('');
    const feedback = question.picked === null ? '' : `<div class="quiz-feedback ${question.picked === question.answer ? 'good' : 'bad'}" role="status"><strong>${question.picked === question.answer ? '答对了！' : '再想想。'}</strong><p>${esc(question.explain)}</p></div><button type="button" class="button primary" data-play-action="quiz-next">${session.index === session.questions.length - 1 ? '查看结果' : '下一题'} →</button>`;
    return `<div class="quiz-progress">${dots}<span>第 ${session.index + 1} / ${session.questions.length} 题</span></div><div class="quiz-question"><h3>${esc(question.q)}</h3></div><div class="quiz-options">${options}</div>${feedback}`;
  }

  function renderAchievements() {
    const cards = achievementList().map(item => `<div class="achievement ${item.done ? 'done' : ''}"><span class="achievement-icon">${item.icon}</span><div><b>${item.title}</b><small>${item.desc}</small><em>${item.done ? '已解锁' : item.progress}</em></div></div>`).join('');
    return `<p class="play-lead">这些小徽章会随着你的学习自然解锁；已发现隐藏彩蛋 ${eggsFound()}/3。</p><div class="achievement-grid">${cards}</div>`;
  }

  function renderBody() {
    if (!dialogBody) return;
    dialogBody.innerHTML = activeTab === 'quiz' ? renderQuiz()
      : activeTab === 'achievements' ? renderAchievements() : renderDaily();
    tabButtons.forEach(button => {
      const active = button.dataset.playTab === activeTab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
  }

  function renderTabs() {
    const heading = dialog?.querySelector('#play-heading');
    if (heading) heading.textContent = activeTab === 'quiz' ? '快问快答'
      : activeTab === 'achievements' ? '冒险成就' : '今日冒险';
    tabButtons.forEach(button => {
      const active = button.dataset.playTab === activeTab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
  }

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'play-dialog';
    dialog.className = 'guide-dialog play-dialog';
    dialog.setAttribute('aria-labelledby', 'play-heading');
    dialog.innerHTML = `<button type="button" class="dialog-close icon-button" data-play-action="close" aria-label="关闭奖励面板">×</button><div class="eyebrow">ADVENTURE PLAYGROUND</div><h2 id="play-heading">今日冒险</h2><div class="play-tabs" role="tablist" aria-label="奖励面板"><button type="button" class="play-tab" role="tab" data-play-tab="daily">今日任务</button><button type="button" class="play-tab" role="tab" data-play-tab="quiz">快问快答</button><button type="button" class="play-tab" role="tab" data-play-tab="achievements">成就</button></div><div class="play-body" id="play-body"></div>`;
    document.body.appendChild(dialog);
    dialogBody = dialog.querySelector('#play-body');
    tabButtons = [...dialog.querySelectorAll('[data-play-tab]')];
    dialog.addEventListener('click', event => {
      const tab = event.target.closest('[data-play-tab]');
      if (tab) {
        activeTab = tab.dataset.playTab;
        renderTabs();
        renderBody();
        return;
      }
      const actionElement = event.target.closest('[data-play-action]');
      if (!actionElement) return;
      const action = actionElement.dataset.playAction;
      if (action === 'close') { dialog.close(); return; }
      if (action === 'open') { openDialog(actionElement.dataset.tab || 'daily'); return; }
      if (action === 'chest') { claimChest(); return; }
      if (action === 'quiz') { startQuiz(); return; }
      if (action === 'quiz-start' || action === 'quiz-restart') { newQuiz(); activeTab = 'quiz'; renderTabs(); renderBody(); return; }
      if (action === 'quiz-answer') { answerQuiz(Number(actionElement.dataset.index)); return; }
      if (action === 'quiz-next') { nextQuiz(); return; }
    });
    return dialog;
  }

  function openDialog(tab = 'daily') {
    ensureToday();
    ensureDialog();
    activeTab = tab === 'quiz' || tab === 'achievements' ? tab : 'daily';
    renderTabs();
    renderBody();
    if (!dialog.open) dialog.showModal();
  }

  function celebrate(kind = 'reward', pieces = 40) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const host = dialog?.open ? dialog : document.body;
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    layer.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < pieces; index++) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = CONFETTI_COLORS[index % CONFETTI_COLORS.length];
      piece.style.setProperty('--dur', `${1.4 + Math.random() * 1.1}s`);
      piece.style.setProperty('--delay', `${Math.random() * 0.35}s`);
      piece.style.setProperty('--rot', `${Math.random() * 360}deg`);
      layer.appendChild(piece);
    }
    host.appendChild(layer);
    setTimeout(() => layer.remove(), 3000);
  }

  function handleGlobalAction(event) {
    const element = event.target.closest('[data-play-action]');
    if (!element || (dialog && dialog.contains(element))) return;
    const action = element.dataset.playAction;
    if (action === 'open') { event.preventDefault(); openDialog(element.dataset.tab || 'daily'); return; }
    if (action === 'quiz') { startQuiz(); return; }
    if (action === 'ask') {
      const toggle = $('#ask-toggle');
      if (!toggle) return;
      if ($('#ask-panel')?.hidden) toggle.click();
      setTimeout(() => $('#ask-input')?.focus(), 30);
      return;
    }
    if (action === 'chest') claimChest();
  }

  window.addEventListener('pystep:play-event', event => {
    const kind = event.detail?.kind;
    if (kind) recordEvent(kind);
  });
  window.addEventListener('pystep:adventure-update', () => refresh());
  document.addEventListener('click', handleGlobalAction);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (ensureToday()) refresh(); else updateBadge(); } });
  setInterval(() => { if (ensureToday()) refresh(); else updateBadge(); }, 60000);

  ensureToday();
  updateBadge();
  if ($('#daily-card')) refresh();
  window.PyStepPlay = Object.freeze({open:openDialog, homeCard, refresh, celebrate,
    foundEgg, eggFound: id => state.eggs[id] === true});
})();
