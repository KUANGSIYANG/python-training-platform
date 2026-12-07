/* PyStep motion orchestration: ambient particles, count-up numbers, ripples, reveal and scroll progress. */
(() => {
  'use strict';
  const root = document.documentElement;
  root.classList.add('motion-ready');
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return;

  const rand = (min, max) => min + Math.random() * (max - min);

  function buildAmbient() {
    if (document.querySelector('.ambient-layer')) return;
    const layer = document.createElement('div');
    layer.className = 'ambient-layer';
    layer.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 26; index++) {
      const star = document.createElement('i');
      star.className = 'ambient-star';
      star.style.setProperty('--x', `${rand(2, 98).toFixed(2)}%`);
      star.style.setProperty('--y', `${rand(2, 96).toFixed(2)}%`);
      star.style.setProperty('--size', `${rand(1, 2.6).toFixed(1)}px`);
      star.style.setProperty('--delay', `${rand(0, 8).toFixed(1)}s`);
      star.style.setProperty('--duration', `${rand(3.4, 8.4).toFixed(1)}s`);
      layer.appendChild(star);
    }
    for (let index = 0; index < 9; index++) {
      const ember = document.createElement('i');
      ember.className = 'ambient-ember';
      ember.style.setProperty('--x', `${rand(4, 96).toFixed(2)}%`);
      ember.style.setProperty('--dx', `${rand(-30, 30).toFixed(0)}px`);
      ember.style.setProperty('--delay', `${rand(0, 12).toFixed(1)}s`);
      ember.style.setProperty('--duration', `${rand(10, 18).toFixed(1)}s`);
      layer.appendChild(ember);
    }
    document.body.appendChild(layer);
  }

  function buildScrollProgress() {
    if (document.querySelector('.scroll-progress')) return;
    const bar = document.createElement('div');
    bar.className = 'scroll-progress';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    let scheduled = false;
    const update = () => {
      scheduled = false;
      const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      bar.style.width = `${max ? Math.min(100, (window.scrollY / max) * 100) : 0}%`;
    };
    const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(update); } };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('hashchange', () => setTimeout(schedule, 80));
    setTimeout(update, 400);
  }

  function addRipples() {
    document.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      const host = event.target.closest?.('button, .button, .play-trigger, .chapter-button, .quiz-option, .achievement, .hud');
      if (!host || host.disabled) return;
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      if (getComputedStyle(host).position === 'static') host.classList.add('motion-ripple-host');
      const size = Math.max(rect.width, rect.height) * 1.7;
      const ripple = document.createElement('span');
      ripple.className = 'motion-ripple';
      ripple.style.width = `${size}px`;
      ripple.style.height = `${size}px`;
      ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
      ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
      host.appendChild(ripple);
      const burst = document.createElement('div');
      burst.className = 'motion-burst';
      burst.style.left = `${event.clientX}px`;
      burst.style.top = `${event.clientY}px`;
      for (let index = 0; index < 7; index++) {
        const spark = document.createElement('span');
        const angle = (Math.PI * 2 * index) / 7 + Math.random() * .5;
        const distance = 24 + Math.random() * 28;
        spark.style.setProperty('--tx', `${Math.cos(angle) * distance}px`);
        spark.style.setProperty('--ty', `${Math.sin(angle) * distance - 4}px`);
        spark.style.background = ['#f4d994', '#7fc6aa', '#c6a3ea'][index % 3];
        spark.style.animationDelay = `${Math.random() * 40}ms`;
        burst.appendChild(spark);
      }
      document.body.appendChild(burst);
      setTimeout(() => burst.remove(), 750);
      setTimeout(() => ripple.remove(), 700);
    }, { passive: true });
  }

  function animateNumber(element) {
    if (!element || element.dataset.motionCounted === '1') return;
    const node = element.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const match = node.nodeValue.trim().match(/^(\d+)(.*)$/);
    if (!match) return;
    element.dataset.motionCounted = '1';
    const target = Number(match[1]);
    if (target <= 0) return;
    const suffix = match[2] || '';
    const started = performance.now();
    const duration = 720;
    const tick = now => {
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      node.nodeValue = `${Math.round(target * eased)}${suffix}`;
      if (progress < 1 && element.isConnected) requestAnimationFrame(tick);
      else node.nodeValue = `${target}${suffix}`;
    };
    node.nodeValue = `0${suffix}`;
    requestAnimationFrame(tick);
  }

  const revealSelector = [
    '.activity-card', '.weak-chapters', '.home-bottom', '.workspace-tools',
    '.roadmap-card', '.stage-card', '.recent-panel', '.tip-panel',
    '.history-card', '.session-problem', '.training-intro', '.training-config',
    '.problem-history', '.catalog-more'
  ].join(',');

  let revealObserver;
  function buildReveal() {
    revealObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          revealObserver.unobserve(entry.target);
        }
      }
    }, { rootMargin: '160px 0px', threshold: 0.04 });
    setTimeout(() => document.querySelectorAll('.reveal:not(.in-view)').forEach(element => element.classList.add('in-view')), 2600);
  }

  function process(rootNode = document) {
    rootNode.querySelectorAll?.('.stat-number, .catalog-ring b, .weekly-ring b, .quiz-score b').forEach(animateNumber);
    if (!revealObserver) return;
    rootNode.querySelectorAll?.(revealSelector).forEach((element, index) => {
      if (element.dataset.revealReady === '1') return;
      element.dataset.revealReady = '1';
      element.classList.add('reveal');
      element.style.setProperty('--reveal-delay', `${Math.min(index, 6) * 45}ms`);
      revealObserver.observe(element);
    });
  }

  let queued = false;
  function queueProcess() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      process(document);
    });
  }

  function start() {
    buildAmbient();
    buildScrollProgress();
    addRipples();
    buildReveal();
    process(document);
    const main = document.querySelector('#main-content');
    if (main) {
      new MutationObserver(queueProcess).observe(main, { childList: true });
    } else {
      new MutationObserver(queueProcess).observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('hashchange', queueProcess);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
