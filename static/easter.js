/* Hidden surprises: Konami code, the hidden star and the platform name. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const isTyping = element => element && (element.matches('input,textarea,select') || element.isContentEditable);
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const KONAMI = ['ArrowUp','ArrowUp','ArrowDown','ArrowDown','ArrowLeft','ArrowRight','ArrowLeft','ArrowRight','b','a'];
  let konamiIndex = 0;
  let nameBuffer = '';
  let nameTimer;

  function found(id) {
    return window.PyStepPlay?.foundEgg?.(id) === true;
  }
  function flyDragon() {
    if (reducedMotion()) return;
    const dragon = document.createElement('div');
    dragon.className = 'egg-dragon';
    dragon.setAttribute('aria-hidden', 'true');
    dragon.textContent = '🐉';
    document.body.appendChild(dragon);
    setTimeout(() => dragon.remove(), 3400);
  }
  function brandMagic() {
    const brand = $('.brand-icon');
    if (!brand) return;
    brand.classList.remove('brand-magic');
    void brand.offsetWidth;
    brand.classList.add('brand-magic');
    setTimeout(() => brand.classList.remove('brand-magic'), 1800);
  }
  function starSparkles(star) {
    if (reducedMotion()) return;
    const rect = star.getBoundingClientRect();
    const layer = document.createElement('div');
    layer.className = 'egg-sparkles';
    layer.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 12; index++) {
      const spark = document.createElement('span');
      spark.style.left = `${rect.left + rect.width / 2}px`;
      spark.style.top = `${rect.top + rect.height / 2}px`;
      spark.style.setProperty('--sx', `${(Math.random() - .5) * 180}px`);
      spark.style.setProperty('--sy', `${(Math.random() - .5) * 140}px`);
      spark.style.setProperty('--delay', `${Math.random() * .25}s`);
      layer.appendChild(spark);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 1700);
  }

  document.addEventListener('keydown', event => {
    if (isTyping(event.target)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === KONAMI[konamiIndex]) {
      konamiIndex += 1;
      if (konamiIndex === KONAMI.length) {
        konamiIndex = 0;
        if (found('konami')) flyDragon();
      }
    } else {
      konamiIndex = key === KONAMI[0] ? 1 : 0;
    }
    if (event.key.length === 1 && /^[a-z]$/i.test(event.key)) {
      nameBuffer = (nameBuffer + event.key.toLowerCase()).slice(-6);
      clearTimeout(nameTimer);
      nameTimer = setTimeout(() => { nameBuffer = ''; }, 2500);
      if (nameBuffer === 'pystep') {
        nameBuffer = '';
        if (found('name')) brandMagic();
      }
    } else if (event.key.length === 1) {
      nameBuffer = '';
    }
  });

  document.addEventListener('click', event => {
    const star = event.target.closest('[data-egg="star"]');
    if (!star) return;
    event.preventDefault();
    const first = found('star');
    star.classList.add('found');
    star.disabled = true;
    if (first) starSparkles(star);
  });

  function syncStars() {
    document.querySelectorAll('[data-egg="star"]').forEach(star => {
      if (window.PyStepPlay?.eggFound?.('star')) {
        star.classList.add('found');
        star.disabled = true;
      }
    });
  }
  window.addEventListener('hashchange', () => setTimeout(syncStars, 140));
  setTimeout(syncStars, 350);
  console.info('%c✦ PyStep', 'color:#f4d994;font-weight:700;font-size:14px',
    '方向键、星星和名字里，藏着三件小事。');
})();
