/* Local RPG progress for first clears. No learner text or API key is stored here. */
(() => {
  'use strict';

  const KEY = 'pystep.adventure.v1';
  const BASE_XP = 100;
  const MAX_BONUS_XP = 50;
  const AI_ID = /^[0-9a-f]{64}$/;
  const LEGACY_ID = /^[1-9]\d{0,5}$/;
  const BONUS_ID = /^[a-z0-9][a-z0-9-]{3,79}$/;
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const blank = () => ({version:1, legacy:{}, ai:{}, bonus:{}, xp:0, combo:0, bestCombo:0,
    lastDay:null, dailyStreak:0, bestDailyStreak:0});

  function validDay(value) {
    if (typeof value !== 'string' || !DAY.test(value)) return false;
    const [year,month,day] = value.split('-').map(Number);
    return new Date(Date.UTC(year,month-1,day)).toISOString().slice(0,10) === value;
  }
  const dayNumber = value => {
    const [year,month,day] = value.split('-').map(Number);
    return Date.UTC(year,month-1,day) / 86400000;
  };
  const dayKey = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  };
  const bounded = (value, max) => Number.isInteger(value) && value >= 0 && value <= max ? value : 0;
  const validLegacyId = id => Number.isInteger(id) && LEGACY_ID.test(String(id));
  const validAiId = id => typeof id === 'string' && AI_ID.test(id);

  function rewardMap(raw, kind) {
    const result = Object.create(null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
    for (const [id,reward] of Object.entries(raw).slice(0,10000)) {
      if ((kind === 'legacy' ? LEGACY_ID.test(id) : AI_ID.test(id)) &&
          Number.isInteger(reward) && reward >= BASE_XP && reward <= BASE_XP + MAX_BONUS_XP) result[id] = reward;
    }
    return result;
  }
  function bonusMap(raw) {
    const result = Object.create(null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
    for (const [id,reward] of Object.entries(raw).slice(0,500)) {
      if (BONUS_ID.test(id) && Number.isInteger(reward) && reward >= 1 && reward <= 500) result[id] = reward;
    }
    return result;
  }
  function totalXp(state) {
    return [
      ...Object.values(state.legacy),
      ...Object.values(state.ai),
      ...Object.values(state.bonus)
    ].reduce((total,reward) => total + reward,0);
  }
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!raw || raw.version !== 1) return blank();
      const state = blank();
      state.legacy = rewardMap(raw.legacy,'legacy');
      state.ai = rewardMap(raw.ai,'ai');
      state.bonus = bonusMap(raw.bonus);
      state.xp = totalXp(state);
      state.combo = bounded(raw.combo,1000000);
      state.bestCombo = Math.max(state.combo,bounded(raw.bestCombo,1000000));
      state.lastDay = validDay(raw.lastDay) ? raw.lastDay : null;
      state.dailyStreak = state.lastDay ? bounded(raw.dailyStreak,1000000) : 0;
      state.bestDailyStreak = Math.max(state.dailyStreak,bounded(raw.bestDailyStreak,1000000));
      return state;
    } catch (_) { return blank(); }
  }
  let state = load();
  let storageAvailable = true;

  function persist() {
    state.xp = totalXp(state);
    try { localStorage.setItem(KEY,JSON.stringify(state));storageAvailable=true;return true; }
    catch (_) { storageAvailable=false;return false; }
  }
  const threshold = level => 100*level + 15*level*(level-1);
  function levelForXp(xp) {
    let level = 0;
    while (level < 1000 && xp >= threshold(level+1)) level++;
    return level;
  }
  function titleForLevel(level) {
    if (level <= 10) return '小兵';
    if (level <= 20) return '斥候';
    if (level <= 30) return '骑士';
    if (level <= 40) return '守卫';
    if (level <= 50) return '指挥官';
    return '传奇勇士';
  }
  function getStatus() {
    const xp = totalXp(state), level = levelForXp(xp);
    const today = dayNumber(dayKey());
    const gap = state.lastDay ? today-dayNumber(state.lastDay) : Infinity;
    return {xp,level,title:titleForLevel(level),combo:state.combo,bestCombo:state.bestCombo,
      dailyStreak:gap === 0 || gap === 1 ? state.dailyStreak : 0,
      bestDailyStreak:state.bestDailyStreak,lastDay:state.lastDay,
      legacyClears:Object.keys(state.legacy).length,aiClears:Object.keys(state.ai).length,
      totalClears:Object.keys(state.legacy).length+Object.keys(state.ai).length,
      bonusXp:Object.values(state.bonus).reduce((total,value) => total + value,0),
      levelStartXp:threshold(level),nextLevelXp:threshold(level+1),storageAvailable};
  }
  function publish(reason, reward = null) {
    const status = getStatus();
    window.dispatchEvent(new CustomEvent('pystep:adventure-update',
      {detail:{reason,reward,status}}));
    return status;
  }
  function markDay() {
    const today = dayKey();
    if (state.lastDay === today) return false;
    state.dailyStreak = state.lastDay && dayNumber(today)-dayNumber(state.lastDay) === 1
      ? state.dailyStreak+1 : 1;
    state.lastDay = today;
    state.bestDailyStreak = Math.max(state.bestDailyStreak,state.dailyStreak);
    return true;
  }
  function firstClear(kind, id) {
    const rewards = kind === 'ai' ? state.ai : state.legacy;
    if (Object.hasOwn(rewards,id)) return 0;
    state.combo = Math.min(1000000,state.combo+1);
    state.bestCombo = Math.max(state.bestCombo,state.combo);
    const gainedXp = BASE_XP + Math.min(MAX_BONUS_XP,10*(state.combo-1));
    rewards[id] = gainedXp;
    return gainedXp;
  }
  function recordLegacy({id,status} = {}) {
    if (!validLegacyId(id) || typeof status !== 'string') return {awarded:false,gainedXp:0,status:getStatus()};
    let changed = markDay(), gainedXp = 0;
    if (status === 'accepted') gainedXp = firstClear('legacy',String(id));
    else if (['wrong_answer','syntax_error','runtime_error','timeout'].includes(status) && state.combo !== 0) {
      state.combo = 0;changed = true;
    }
    if (gainedXp) changed = true;
    if (changed) persist();
    const reward = {kind:'legacy',id:String(id),firstClear:gainedXp > 0,gainedXp};
    return {awarded:gainedXp > 0,gainedXp,status:publish('legacy-submit',reward)};
  }
  function recordAi({id,verdict} = {}) {
    if (!['correct','incorrect','uncertain'].includes(verdict) ||
        (verdict === 'correct' && !validAiId(id)))
      return {awarded:false,gainedXp:0,status:getStatus()};
    let changed = markDay(), gainedXp = 0;
    if (verdict === 'correct') gainedXp = firstClear('ai',id);
    else if (verdict === 'incorrect' && state.combo !== 0) {state.combo=0;changed=true;}
    if (gainedXp) changed = true;
    if (changed) persist();
    const reward = {kind:'ai',id:validAiId(id) ? id : null,firstClear:gainedXp > 0,gainedXp};
    return {awarded:gainedXp > 0,gainedXp,status:publish('ai-evaluation',reward)};
  }
  function syncLegacy(ids, {resetCombo = false} = {}) {
    if (!Array.isArray(ids)) return getStatus();
    const accepted = new Set(ids.filter(validLegacyId).map(String));
    let changed = false;
    for (const id of Object.keys(state.legacy)) if (!accepted.has(id)) {delete state.legacy[id];changed=true;}
    for (const id of accepted) if (!Object.hasOwn(state.legacy,id)) {state.legacy[id]=BASE_XP;changed=true;}
    if (resetCombo && state.combo) {state.combo=0;changed=true;}
    if (changed) {persist();return publish('legacy-sync');}
    return getStatus();
  }
  function syncAi(items) {
    if (!Array.isArray(items)) return getStatus();
    let changed = false;
    for (const item of items) {
      const id = typeof item === 'string' ? item : item?.id;
      if (validAiId(id) && !Object.hasOwn(state.ai,id)) {state.ai[id]=BASE_XP;changed=true;}
    }
    if (changed) {persist();return publish('ai-sync');}
    return getStatus();
  }
  function grantBonusXp({id, amount} = {}) {
    if (!BONUS_ID.test(String(id)) || !Number.isInteger(amount) || amount < 1 || amount > 500 ||
        Object.hasOwn(state.bonus,String(id))) {
      return {awarded:false,gainedXp:0,status:getStatus()};
    }
    state.bonus[String(id)] = amount;
    markDay();
    persist();
    return {awarded:true,gainedXp:amount,
      status:publish('bonus',{kind:'bonus',id:String(id),firstClear:true,gainedXp:amount})};
  }

  window.PyStepAdventure = Object.freeze({getStatus,recordLegacy,recordAi,syncLegacy,syncAi,
    grantBonusXp});
})();
