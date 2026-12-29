'use strict';

const $ = id => document.getElementById(id);
const editor = $('card-editor');
const editForm = $('edit-form');
const editFields = ['cat', 'title', 'concept', 'body', 'example', 'insight', 'difficulty'];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const seen = new Set();
let cards = [];
let categories = [];
const mine = '@mine';
const deck = new URLSearchParams(location.search).get('deck');
let selected = deck === 'mine' ? mine : deck === 'shared' ? 'shared' : 'all';
let cloudState = 'guest';
let publicFailed = false;
let current = null;
let busy = false;
let saving = false;
const readCards = new Set();
let showingAnswer = false;
let adminToken = '';

// Personal IDs and display fields stay separate from the public review format.
function personalCard(row) {
  return {
    id: 'mine:' + row.id, cat: mine, personal: row, title: row.question,
    difficulty: row.category || '未分类', body: row.answer || (!row.note && !row.photoUrl ? '还没写答案，点「编辑卡片」补充。' : ''),
    insight: row.note
  };
}

async function readPersonalCards() {
  const result = [];
  let after = '';
  do {
    const response = await fetch('/api/personal-box?page=1&after=' + encodeURIComponent(after), {
      cache: 'no-store', signal: AbortSignal.timeout(10000)
    });
    if (response.status === 401 || response.status === 404) return {state: 'guest', cards: []};
    if (!response.ok) throw new Error('云端盒暂时无法读取');
    const page = await response.json();
    result.push(...page.cards.map(personalCard));
    after = page.next;
  } while (after);
  return {state: 'connected', cards: result};
}

function render(card) {
  const category = categories.find(item => item.id === card.cat);
  $('category').textContent = card.personal ? '我的盒' : category?.name || card.cat;
  for (const key of ['title', 'concept', 'body', 'example', 'insight', 'difficulty']) {
    $(key).textContent = card[key] || '';
  }
  $('example').hidden = !card.example;
  $('concept').hidden = !card.concept;
  $('body').hidden = !card.body;
  $('insight').hidden = !card.insight;
  $('source').hidden = Boolean(card.personal);
  const photo = $('my-photo');
  const imageUrl = card.personal?.photoUrl || (card.photoUrl === '/api/public-photo?id=' + card.id && card.photoUrl);
  photo.hidden = !imageUrl;
  photo.alt = card.personal ? '我的卡片附图' : '公开分享附图';
  if (photo.hidden) photo.removeAttribute('src');
  else photo.src = imageUrl;
  $('source-text').textContent = card.verification === 'verified' ? '已人工核验' : '尚未核验事实';
  $('source-links').replaceChildren();
  for (const source of card.sources || []) {
    const item = document.createElement('li');
    item.textContent = source.title;
    if (/^https?:\/\//i.test(source.url || '')) {
      const link = document.createElement('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = source.title;
      item.replaceChildren(link);
    }
    $('source-links').append(item);
  }
  $('source').open = false;
  $('card').style.setProperty('--accent', category?.accent || '145, 121, 181');
}

const picker = $('topic-picker');
const topicToggle = $('topic-toggle');
const topics = $('topics');

function setTopicsOpen(open) {
  topics.hidden = !open;
  topicToggle.setAttribute('aria-expanded', String(open));
}

topicToggle.onclick = () => setTopicsOpen(topics.hidden);
picker.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !topics.hidden) {
    setTopicsOpen(false);
    topicToggle.focus();
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const options = [...topics.querySelectorAll('button:enabled')];
  if (!options.length) return;
  event.preventDefault();
  setTopicsOpen(true);
  const step = event.key === 'ArrowDown' ? 1 : -1;
  const index = options.indexOf(document.activeElement);
  const next = index < 0 ? (step > 0 ? 0 : options.length - 1) : (index + step + options.length) % options.length;
  options[next].focus();
});
function dismissTopics(event) {
  if (!topics.hidden && !picker.contains(event.target)) setTopicsOpen(false);
}
document.addEventListener('click', event => {
  if (topics.hidden || picker.contains(event.target)) return;
  // Tapping the card outside the list should dismiss it without turning the card.
  if ($('card').contains(event.target) && !event.target.closest('button,a,input,details')) {
    event.stopPropagation();
  }
  setTopicsOpen(false);
}, true);
document.addEventListener('focusin', dismissTopics);

function updateControls() {
  const available = new Set(cards.map(card => card.cat));
  for (const button of document.querySelectorAll('.filters button')) {
    const category = button.dataset.category;
    button.disabled = busy || (category !== 'all' && category !== mine && !available.has(category));
    button.classList.toggle('selected', category === selected);
    button.setAttribute('aria-pressed', String(category === selected));
  }
  const topic = categories.find(category => category.id === selected);
  $('topic-label').textContent = topic?.name || '选择分类';
  $('topic-dot').hidden = !topic?.accent;
  if (topic?.accent) $('topic-dot').style.backgroundColor = `rgb(${topic.accent})`;
  picker.hidden = initialized && !categories.length;
  topicToggle.disabled = busy || !categories.length;
  if (topicToggle.disabled) setTopicsOpen(false);
  $('draw').disabled = busy || !current;
  $('edit-card').disabled = busy || !current;
  $('flip').setAttribute('aria-disabled', String(busy || !current));
  $('card').setAttribute('aria-busy', String(busy));
  resumeRefresh();
}

function showFace(answer) {
  showingAnswer = answer;
  $('card').classList.toggle('answer-side', answer);
  $('title').hidden = answer;
  $('answer').hidden = !answer;
  $('flip-label').textContent = answer ? '回看问题' : '翻看答案';
  if (answer) readCards.add(current.id);
  $('status').textContent = readCards.size ? `本次已读 ${readCards.size} 张` : '';
}

function prepare() {
  let pool = cards.filter(card => selected === 'all' || card.cat === selected);
  if (selected === 'all' && cloudState === 'connected') {
    // Prefer the editable private original in mixed draws. The public
    // collection is always accessible through its own filter.
    const questions = new Set(cards.filter(c => c.personal).map(c => c.title));
    pool = pool.filter(c => c.cat !== 'shared' || !questions.has(c.title));
  }
  if (!pool.length && cards.length && selected !== mine && selected !== 'shared') {
    selected = 'all';
    pool = cards;
  }
  let available = pool.filter(card => !seen.has(card.id));
  if (!available.length) {
    pool.forEach(card => seen.delete(card.id));
    available = pool.filter(card => card.id !== current?.id);
    if (!available.length) available = pool;
  }
  current = available[Math.floor(Math.random() * available.length)] || null;
  const needsLogin = selected === mine && cloudState === 'guest';
  $('mine-login').hidden = !needsLogin;
  $('draw').hidden = needsLogin;
  if (!needsLogin) {
    $('mine-password').value = '';
    $('mine-message').textContent = '';
  }
  if (!current) {
    $('card-content').hidden = true;
    $('card').classList.remove('answer-side');
    $('card-empty').hidden = needsLogin;
    $('card-empty').textContent = selected === mine
      ? cloudState === 'connected' ? '云端盒还没有卡片。去「我的盒」新建或同步本机卡片。' : '暂时无法读取云端盒，请再点一次「只抽我的」重试。'
      : publicFailed ? '公共知识库读取失败，请刷新重试。' : '知识库暂时没有可抽取的卡片。';
    $('my-photo').removeAttribute('src');
    for (const key of ['title','concept','body','example','insight','difficulty','category']) $(key).textContent = '';
    $('status').textContent = '';
    return;
  }
  seen.add(current.id);
  showFace(false);
  render(current);
  $('card-empty').hidden = true;
  $('card-content').hidden = false;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, reducedMotion.matches ? 0 : ms));

async function draw() {
  if (busy || editor.open) return;
  $('flip-effect').replaceChildren();
  busy = true;
  updateControls();
  $('card').classList.remove('entering');
  $('card').classList.add('leaving');
  await pause(170);
  prepare();
  $('card').classList.replace('leaving', 'entering');
  keepCardInView();
  await pause(280);
  busy = false;
  updateControls();
}

function keepCardInView() {
  const stage = $('card').parentElement;
  if (stage.getBoundingClientRect().top < 0) stage.scrollIntoView({block: 'start'});
}

function flipMotion(event, rect, direction = 0) {
  const point = (value, start, size) => Math.max(-1, Math.min(1, 2 * (value - start) / size - 1));
  let x = direction || (event.detail ? point(event.clientX, rect.left, rect.width) : 0);
  let y = !direction && event.detail ? point(event.clientY, rect.top, rect.height) : 0;
  const leverage = Math.min(1, Math.hypot(x, y));
  if (leverage < .15) {
    x = showingAnswer ? -1 : 1;
    y = 0;
  }
  // Rotate around the closest edge's axis. The other coordinate twists the
  // axis in screen space, so both halves meet along the same diagonal.
  const sideways = Math.abs(x) >= Math.abs(y);
  const sign = sideways ? Math.sign(x) : -Math.sign(y);
  const roll = (sideways ? 1 : -1) * x * y * 19;
  const axis = sideways ? 'Y' : 'X';
  const slide = sideways ? x * 9 : x * 3;
  const rise = 9 + leverage * 6 - y * 4;
  const duration = 560 - leverage * 95;

  function pose(angle, lift, scale, adjustY = 0, stretch = 1) {
    const dx = slide * lift;
    const dy = adjustY - rise * lift;
    return `translate3d(${dx}px, ${dy}px, ${lift * 36}px)
      rotateZ(${roll * lift}deg) rotate${axis}(${sign * angle}deg) scale(${scale}, ${scale * stretch})`;
  }
  return {pose, duration, sideways, x, y};
}

async function turnOver(card, event, drag) {
  const start = drag?.rect || card.getBoundingClientRect();
  const motion = flipMotion(event, start, drag?.direction);
  const {pose, sideways, x, y} = motion;
  // Continue from the actual finger position, skipping the tap's press phase.
  const exit = drag ? Math.max(55, 205 * (1 - drag.progress) - 55 * drag.speed) : motion.duration * .45;
  const duration = exit + motion.duration * .55;
  const shadow = $('cast-shadow');
  const glint = $('glint');
  const distance = Math.max(1550, start.height * 2.2);
  const stage = card.parentElement;
  stage.style.perspective = distance + 'px';
  glint.style.setProperty('--light-angle', Math.atan2(y, x) + Math.PI / 2 + 'rad');
  const shadowMotion = shadow.animate([
    {opacity: 0, transform: 'translateY(0) scale(1)'},
    {opacity: .85, transform: `translate(${-x * 12}px, 19px) scale(${sideways ? '.48,.88' : '.9,.42'})`, offset: exit / duration},
    {opacity: 0, transform: 'translateY(0) scale(1)'}
  ], {duration, easing: 'ease-in-out'});
  const sheen = glint.animate([
    {opacity: drag?.light || 0}, {opacity: .85, offset: exit / duration}, {opacity: .52, offset: (exit + 42) / duration}, {opacity: 0}
  ], {duration});
  try {
    const outgoing = drag ? [
      {transform: drag.transform, easing: 'cubic-bezier(.3,.15,.7,.55)'}
    ] : [
      {transform: pose(0, 0, 1), easing: 'ease-out'},
      {transform: pose(3, -.13, .992), offset: .26, easing: 'cubic-bezier(.45,0,.78,.55)'}
    ];
    outgoing.push({transform: pose(89.7, 1, .91)});
    await card.animate(outgoing, {duration: exit}).finished.catch(() => {});

    showFace(!showingAnswer);
    keepCardInView();
    const end = card.getBoundingClientRect();
    // A long answer can change the height and scroll position. Keep the
    // incoming edge aligned with the outgoing one before settling.
    const delta = start.top + start.height / 2 - end.top - end.height / 2;
    const stretch = sideways ? start.height / end.height : 1;
    stage.style.perspective = Math.max(distance, end.height * 2.2) + 'px';
    await card.animate([
      {transform: pose(-89.7, 1, .91, delta, stretch), easing: 'cubic-bezier(.22,.56,.48,1)'},
      {transform: pose(1.6, -.04, 1.002), offset: .71, easing: 'ease-in-out'},
      {transform: pose(-.42, .025, 1), offset: .88, easing: 'ease-out'},
      {transform: pose(0, 0, 1)}
    ], {duration: motion.duration * .55}).finished.catch(() => {});
  } finally {
    shadowMotion.cancel();
    sheen.cancel();
    stage.style.removeProperty('perspective');
  }
}

// Draw in page coordinates so scrolling moves the burst and card together.
// Size the bitmap only for the visible part of the page, even on long answers.
function backgroundScene(effect) {
  const layer = $('flip-effect');
  const page = layer.getBoundingClientRect();
  const top = Math.max(0, page.top);
  const width = page.width;
  const height = Math.min(innerHeight, page.bottom) - top;
  if (height <= 0 || !width) return;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(3000000 / (width * height)));
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil(height * ratio);
  canvas.className = effect;
  canvas.style.cssText = `width:${width}px;height:${height}px;top:${top - page.top}px`;
  ctx.scale(ratio, ratio);
  ctx.lineJoin = ctx.lineCap = 'round';
  const rect = $('card').getBoundingClientRect();
  const box = {l: rect.left - page.left, r: rect.right - page.left, t: rect.top - top, b: rect.bottom - top};
  const accent = `rgb(${$('card').style.getPropertyValue('--accent')})`;
  // The opaque card and translucent controls composite above the canvas.
  layer.replaceChildren(canvas);
  return {canvas, ctx, box, width, height, accent};
}

function drawRipples({ctx, box, width, height, accent}, time) {
  const {l, r, t, b} = box;
  for (let i = 0; i < 4; i++) {
    const p = (time - i * .105) / .68;
    if (p <= 0 || p >= 1) continue;
    const reach = 1 - (1 - p) ** 2;
    const x = l - Math.max(20, l * 1.12) * reach;
    const y = t - Math.max(26, t * 1.12) * reach;
    const w = r + Math.max(20, (width - r) * 1.12) * reach - x;
    const h = b + Math.max(26, (height - b) * 1.12) * reach - y;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, 23 + reach * Math.min(w, h) * .32);
    else ctx.rect(x, y, w, h);
    ctx.strokeStyle = i % 2 ? '#56adbd' : accent;
    ctx.globalAlpha = .09 * (1 - p);
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.globalAlpha = .64 * (1 - p);
    ctx.lineWidth = 2.2 - p;
    ctx.stroke();
  }
}

// Sample each edge independently. In narrow gutters, send sparks along
// the edge as well as outward, instead of losing them offscreen immediately.
function edgeTrails({box, width, height, accent}, effect) {
  const colors = [accent, '#5b9fe3', '#50bba8', '#eea347', '#dd7b92', '#9874d6'];
  const {l, r, t, b} = box;
  const trails = [];
  const bolt = effect === 'bolt';
  for (let side = 0; side < 4; side++) {
    const horizontal = side < 2;
    const sign = side % 2 ? 1 : -1;
    const edge = [t, b, l, r][side];
    const gap = sign > 0 ? (horizontal ? height : width) - edge : edge;
    if (gap <= 0) continue;
    const start = horizontal ? l : Math.max(0, t);
    const end = horizontal ? r : Math.min(height, b);
    const count = bolt ? 4 : Math.min(32, Math.ceil((end - start) / 22));
    for (let i = 0; i < count; i++) {
      const u = (i + .2 + Math.random() * .6) / count;
      const at = start + (end - start) * u;
      const reach = gap * (.5 + Math.random() * .6);
      const narrow = bolt && gap < 54;
      const drift = narrow ? (i % 2 ? 1 : -1) * (58 + Math.random() * 38)
        : (u - .5) * Math.min(360, gap + 130) + (Math.random() - .5) * 94;
      const points = [];
      const steps = bolt ? (narrow ? 5 : 9) : 1;
      for (let j = 0; j <= steps; j++) {
        const bend = j > 0 && j < steps;
        const f = (j + (bend ? Math.random() * 1.4 - .7 : 0)) / steps;
        const zig = bend ? (Math.random() - .5) * (narrow ? 9 : 44) : 0;
        const a = edge + sign * (f * (reach + 4) - 4 + (narrow ? zig : 0));
        const along = at + drift * f + (narrow ? 0 : zig);
        points.push(horizontal ? [along, a] : [a, along]);
      }
      trails.push({points, delay: Math.random() * .16, size: 5 + Math.random() * 5,
        color: bolt ? [accent, '#508ee4', '#7d77de'][i % 3] : colors[i % colors.length]});
    }
  }
  return trails;
}

function drawTrails(ctx, trails, effect, time) {
  for (const {points, delay, color, size} of trails) {
    const p = (time - delay) / .84;
    if (p <= 0 || p >= 1) continue;
    const reach = 1 - (1 - p) ** 2;
    const alpha = Math.min(1, p * 9, (1 - p) * 2);
    if (effect === 'bolt') {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      const tip = Math.min(points.length - 1, Math.ceil(reach * points.length * 1.3));
      for (let j = 1; j <= tip; j++) ctx.lineTo(...points[j]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 8;
      ctx.globalAlpha = .12 * alpha;
      ctx.stroke();
      ctx.lineWidth = 2.4;
      ctx.globalAlpha = .78 * alpha;
      ctx.stroke();
      continue;
    }
    const [[x, y], [toX, toY]] = points;
    const pixel = effect === 'pixel';
    ctx.save();
    ctx.fillStyle = color;
    ctx.translate(x + (toX - x) * reach, y + (toY - y) * reach);
    ctx.globalAlpha = .88 * alpha;
    if (pixel) {
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.globalAlpha *= .45;
      ctx.fillRect(7, -10, size * .55, size * .55);
    } else {
      ctx.rotate(size + p * 7);
      ctx.fillRect(-size, -2.5, size * 2, 5);
    }
    ctx.restore();
  }
}

let lastEffect;
function playFlipEffect() {
  const choices = ['ripple', 'ribbon', 'pixel', 'bolt'].filter(name => name !== lastEffect);
  const effect = choices[Math.floor(Math.random() * choices.length)];
  const scene = backgroundScene(effect);
  if (!scene) return;
  lastEffect = effect;
  const trails = effect === 'ripple' ? null : edgeTrails(scene, effect);
  const start = performance.now();
  function frame(now) {
    if (!scene.canvas.isConnected) return;
    const time = (now - start) / 1050;
    if (time >= 1 || reducedMotion.matches) {
      scene.canvas.remove();
      return;
    }
    scene.ctx.clearRect(0, 0, scene.width, scene.height);
    if (trails) drawTrails(scene.ctx, trails, effect, time);
    else drawRipples(scene, time);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => $('flip-effect').replaceChildren());

async function flipCard(event, drag) {
  if ((busy && !drag) || !current || editor.open) return;
  const card = $('card');
  $('flip-effect').replaceChildren();
  busy = true;
  updateControls();
  card.classList.remove('entering');
  try {
    if (reducedMotion.matches || typeof card.animate !== 'function') {
      showFace(!showingAnswer);
      keepCardInView();
    } else {
      await turnOver(card, event, drag);
      if (!reducedMotion.matches) playFlipEffect();
    }
  } finally {
    busy = false;
    updateControls();
  }
}

function enableSwipe(card) {
  let drag;
  let suppressClick = false;
  const glint = $('glint');

  // Only use recent movement. A pause before release cancels a flick.
  function sample(event) {
    const point = {x: event.clientX, time: event.timeStamp};
    const samples = drag.samples;
    samples.push(point);
    while (samples.length > 2 && point.time - samples[0].time > 100) samples.shift();
    return (point.x - samples[0].x) / Math.max(12, point.time - samples[0].time);
  }

  function move(event) {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.rect) {
      if (Math.hypot(dx, dy) < 8) return;
      suppressClick = true;
      if (Math.abs(dx) < Math.abs(dy) * 1.2 || busy || editor.open || window.getSelection()?.toString()) {
        drag = null;
        return;
      }
      card.setPointerCapture(event.pointerId);
      busy = true;
      updateControls();
      $('flip-effect').replaceChildren();
      card.classList.remove('entering');
      drag.rect = card.getBoundingClientRect();
      card.parentElement.style.perspective = Math.max(1550, drag.rect.height * 2.2) + 'px';
    }
    sample(event);
    drag.direction = Math.sign(dx) || 1;
    if (reducedMotion.matches || !card.animate) return;
    const progress = Math.min(.9, Math.abs(dx) / (drag.rect.width * .76));
    const {pose} = flipMotion(event, drag.rect, drag.direction);
    drag.progress = progress;
    drag.transform = pose(progress * 89.7, progress, 1 - progress * .09);
    drag.light = progress * .8;
    card.style.transform = drag.transform;
    glint.style.setProperty('--light-angle', drag.direction * 90 + 'deg');
    glint.style.opacity = drag.light;
  }

  async function finish(event, cancelled = false) {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    const state = drag;
    const dx = cancelled ? 0 : event.clientX - state.x;
    const speed = cancelled ? 0 : sample(event) * Math.sign(dx);
    drag = null;
    if (cancelled) suppressClick = true;
    if (!state.rect) {
      if (cancelled || state.button) return;
      // A browser may omit click immediately after a flick. Handle short
      // touch taps here and consume any follow-up click exactly once.
      suppressClick = true;
      if (Math.hypot(dx, event.clientY - state.y) < 8 &&
          event.timeStamp - state.samples[0].time < 500 && !window.getSelection()?.toString()) {
        return flipCard({detail: 1, clientX: event.clientX, clientY: event.clientY});
      }
      return;
    }
    card.style.removeProperty('transform');
    card.parentElement.style.removeProperty('perspective');
    glint.style.removeProperty('opacity');
    const far = Math.abs(dx) >= state.rect.width * .28;
    const flick = Math.abs(dx) >= 18 && speed >= .5;
    if (!cancelled && speed > -.45 && (far || flick)) {
      state.speed = Math.max(0, Math.min(speed, 1.5));
      state.direction = Math.sign(dx);
      return flipCard(event, state);
    }
    // Snap back without changing the visible face or marking the card read.
    try {
      if (state.transform && !reducedMotion.matches) {
        const {pose} = flipMotion(event, state.rect, state.direction);
        glint.animate([{opacity: state.light}, {opacity: 0}], {duration: 150});
        await card.animate([
          {transform: state.transform, easing: 'ease-out'},
          {transform: pose(-1.2, 0, 1), offset: .75, easing: 'ease-in-out'},
          {transform: pose(0, 0, 1)}
        ], {duration: 220}).finished.catch(() => {});
      }
    } finally {
      busy = false;
      updateControls();
    }
  }

  card.addEventListener('pointerdown', event => {
    if (!event.isPrimary) return;
    suppressClick = false;
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
    if (!current || busy || editor.open || !topics.hidden || event.target.closest('button:not(#flip),a,details')) return;
    drag = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      button: event.target.closest('#flip'), samples: [], progress: 0
    };
    sample(event);
  });
  card.addEventListener('pointermove', move);
  card.addEventListener('pointerup', event => finish(event));
  card.addEventListener('pointercancel', event => finish(event, true));
  card.addEventListener('lostpointercapture', event => {
    if (event.target === card) void finish(event, true);
  });
  window.addEventListener('pointerdown', event => {
    if (!event.isPrimary && drag) void finish(null, true);
  }, true);
  window.addEventListener('blur', () => finish(null, true));
  // Mobile browsers can still synthesize a click after pointerup.
  card.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

function createSourceRow({title = '', url = ''} = {}) {
  const row = document.createElement('div');
  row.className = 'source-row';
  const titleInput = document.createElement('input');
  titleInput.value = title;
  titleInput.placeholder = '来源名称';
  titleInput.setAttribute('aria-label', '来源名称');
  titleInput.maxLength = 500;
  const urlInput = document.createElement('input');
  urlInput.value = url;
  urlInput.placeholder = '网址（可选）';
  urlInput.setAttribute('aria-label', '来源网址');
  urlInput.inputMode = 'url';
  urlInput.maxLength = 2000;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'text-button';
  remove.textContent = '移除';
  remove.setAttribute('aria-label', '移除这条来源');
  remove.onclick = () => {
    row.remove();
    $('add-source').disabled = false;
    $('add-source').focus();
  };
  row.append(titleInput, urlInput, remove);
  $('edit-sources').append(row);
  $('add-source').disabled = $('edit-sources').children.length >= 10;
  return titleInput;
}

function confirmRemoval(value) {
  $('edit-fields').hidden = value || Boolean(current?.personal);
  $('personal-fields').hidden = value || !current?.personal;
  $('edit-actions').hidden = value;
  $('delete-confirm').hidden = !value;
  if (editor.open) $(value ? 'cancel-delete' : 'start-delete').focus();
}

function openEditor() {
  if (busy || !current) return;
  $('flip-effect').replaceChildren();
  const personal = current.personal;
  $('edit-fields').disabled = Boolean(personal);
  $('personal-fields').disabled = !personal;
  $('edit-access').hidden = Boolean(personal || adminToken);
  $('delete-description').textContent = personal
    ? '这张卡会从你的云端盒和个人抽卡中删除。'
    : '删除后，所有用户都抽不到这张卡。版本历史会保留。';
  confirmRemoval(false);
  $('edit-token').value = '';
  $('edit-status').textContent = '';
  if (personal) {
    $('personal-title').value = personal.question;
    $('personal-category').value = personal.category;
    $('personal-answer').value = personal.answer;
    $('personal-note').value = personal.note;
    editor.showModal();
    $('personal-title').focus();
    return;
  }
  $('edit-insight').maxLength = current.cat === 'shared' ? 800 : 300;
  for (const key of editFields) $('edit-' + key).value = current[key] || '';
  $('edit-tags').value = (current.tags || []).join('，');
  $('edit-sources').replaceChildren();
  $('add-source').disabled = false;
  for (const source of current.sources || []) createSourceRow(source);
  $('edit-extra').open = false;
  editor.showModal();
  $('edit-title').focus();
}

async function changeCard(action) {
  if (saving || !editor.open || !current) return;
  const personal = current.personal;
  const token = adminToken || $('edit-token').value.trim();
  if (!personal && !token) {
    $('edit-status').textContent = '请输入管理员口令。';
    $('edit-token').focus();
    return;
  }
  const payload = personal
    ? {action: action === 'archive' ? 'delete' : 'update', id: personal.id, revision: personal.revision}
    : {action, id: current.id, baseVersion: current.version};
  if (personal && action === 'update') {
    // Omit photo so a text-only edit preserves the original attachment.
    Object.assign(payload, {
      question: $('personal-title').value.trim(), category: $('personal-category').value.trim(),
      answer: $('personal-answer').value.trim(), note: $('personal-note').value.trim()
    });
  } else if (action === 'update') {
    payload.card = Object.fromEntries(editFields.map(key => [key, $('edit-' + key).value.trim()]));
    const tags = $('edit-tags').value;
    payload.card.tags = tags === (current.tags || []).join('，')
      ? current.tags || [] : tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean);
    payload.card.sources = Array.from($('edit-sources').children, row => ({
      title: row.children[0].value.trim(), url: row.children[1].value.trim()
    })).filter(source => source.title || source.url);
    if (!payload.card.sources.length || payload.card.sources.some(source => !source.title)) {
      $('edit-extra').open = true;
      $('edit-status').textContent = '请至少填写一条来源名称。';
      $('edit-sources').querySelector('input:not([disabled])')?.focus();
      return;
    }
  }
  saving = true;
  $('edit-fields').disabled = true;
  $('personal-fields').disabled = true;
  $('edit-status').textContent = action === 'archive' ? '正在删除…' : '正在保存…';
  const controls = ['close-edit', 'start-delete', 'cancel-delete', 'confirm-delete', 'save-edit', 'edit-token'];
  controls.forEach(id => { $(id).disabled = true; });
  try {
    const headers = {'Content-Type': 'application/json'};
    if (!personal) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(personal ? '/api/personal-box' : '/api/admin/card', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) {
      if (personal && response.status === 401) {
        $('edit-status').textContent = '登录已过期。请关闭编辑，点击「只抽我的」重新登录。';
        refreshPending = true;
        return;
      }
      if (!personal && response.status === 401) {
        adminToken = '';
        $('edit-access').hidden = false;
        $('edit-token').value = '';
      }
      $('edit-status').textContent = result.error || '操作未完成，请重试。';
      return;
    }
    if (!personal) adminToken = token;
    const saved = personal ? personalCard(result) : result;
    if (action === 'archive') {
      cards = cards.filter(card => card.id !== saved.id);
      seen.delete(saved.id);
      if (personal) updateDeckInfo();
      prepare();
    } else {
      cards = cards.map(card => card.id === saved.id ? saved : card);
      current = saved;
      if (selected !== 'all') selected = saved.cat;
      render(saved);
    }
    editor.close();
    updateControls();
    $('status').textContent = action === 'archive' ? '已从抽卡中移除' : '卡片已保存';
    if (action === 'archive' && current) $('draw').focus();
  } catch {
    $('edit-status').textContent = '连接中断，请刷新确认结果后再操作。';
  } finally {
    saving = false;
    $('edit-fields').disabled = Boolean(personal);
    $('personal-fields').disabled = !personal;
    controls.forEach(id => { $(id).disabled = false; });
    if (!$('edit-access').hidden && !$('edit-token').value) $('edit-token').focus();
  }
}

function updateDeckInfo() {
  const count = cards.filter(card => card.personal).length;
  $('mine-filter').textContent = cloudState === 'connected' ? '只抽我的 · ' + count : '只抽我的';
  const note = $('deck-note');
  note.replaceChildren();
  if (cloudState === 'failed' && selected !== mine) note.append('云端盒暂时无法连接，请稍后刷新。');
  else if (publicFailed && selected !== mine) note.append('公共库暂时不可用。');
  note.hidden = !note.childNodes.length;
}

function applyPersonal(result) {
  cloudState = result.state;
  cards = cards.filter(card => !card.personal).concat(result.cards);
  updateDeckInfo();
}

async function loadPublic() {
  const responses = await Promise.all([fetch('/api/cards'), fetch('/api/categories')]);
  if (responses.some(response => !response.ok)) throw new Error('读取失败');
  return Promise.all(responses.map(response => response.json()));
}

const loadPersonal = () => readPersonalCards().catch(() => ({state: 'failed', cards: []}));
let initialized = false;
let refreshing = false;
let loginAttempt = 0;

$('mine-login').onsubmit = async event => {
  event.preventDefault();
  if (busy || selected !== mine || cloudState !== 'guest') return;
  const field = $('mine-password');
  const message = $('mine-message');
  const password = field.value.trim();
  if (!password) {
    message.textContent = '请输入个人盒口令。';
    return;
  }
  loginAttempt++;
  busy = true;
  $('mine-submit').disabled = true;
  field.disabled = true;
  updateControls();
  message.textContent = '正在打开云端盒…';
  try {
    const response = await fetch('/api/personal-box/login', {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + password},
      body: '{}', signal: AbortSignal.timeout(10000)
    });
    if (response.status === 401) {
      message.textContent = '个人盒口令不正确，请重试。';
      return;
    }
    if (!response.ok) throw new Error();
    const personal = await readPersonalCards();
    if (personal.state !== 'connected') {
      message.textContent = '登录状态未保存，请允许此网站使用 Cookie 后重试。';
      return;
    }
    applyPersonal(personal);
    prepare();
    keepCardInView();
  } catch {
    message.textContent = '连接失败，请稍后重试。';
  } finally {
    field.value = '';
    field.disabled = false;
    $('mine-submit').disabled = false;
    busy = false;
    updateControls();
    if (!$('mine-login').hidden) field.focus();
  }
};

// Keep the current face when returning from another tab. Drop deleted or
// inaccessible cards instead of ever copying them to the public library.
async function refreshPersonal() {
  if (!initialized || refreshing || document.hidden) return;
  if (busy || editor.open) {
    refreshPending = true;
    return;
  }
  refreshing = true;
  const attempt = loginAttempt;
  try {
    const result = await loadPersonal();
    if (attempt !== loginAttempt) return;
    if (busy || editor.open) {
      refreshPending = true;
      return;
    }
    applyPersonal(result);
    if (current?.personal) {
      const latest = result.cards.find(card => card.id === current.id);
      if (latest) {
        current = latest;
        render(current);
      } else prepare();
    } else if (!current) prepare();
    updateControls();
  } finally {
    refreshing = false;
  }
}

let refreshPending = false;
function resumeRefresh() {
  if (refreshPending && !busy && !editor.open) {
    refreshPending = false;
    void refreshPersonal();
  }
}

async function initialize() {
  busy = true;
  updateControls();
  try {
    const [library, personal] = await Promise.all([loadPublic().catch(() => null), loadPersonal()]);
    publicFailed = !library;
    [cards, categories] = library || [[], []];
    for (const category of [{id: 'all', name: '随便看看'}, {id: mine, name: '只抽我的'}, ...categories]) {
      const nav = category.id === 'all' || category.id === mine ? $('draw-modes') : topics;
      const button = document.createElement('button');
      if (category.id === mine) button.id = 'mine-filter';
      button.type = 'button';
      button.className = 'glass';
      button.dataset.category = category.id;
      if (category.accent) {
        const dot = document.createElement('i');
        dot.className = 'dot';
        dot.style.backgroundColor = `rgb(${category.accent})`;
        button.append(dot);
      }
      button.append(category.name);
      button.onclick = () => {
        if (busy || editor.open) return;
        const restoreFocus = nav === topics && topics.contains(document.activeElement);
        setTopicsOpen(false);
        if (selected === category.id) {
          if (restoreFocus) topicToggle.focus({preventScroll: true});
          if (selected === mine) void refreshPersonal();
          return;
        }
        selected = category.id;
        history.replaceState(null, '', selected === mine ? '/?deck=mine' : selected === 'shared' ? '/?deck=shared' : '/');
        updateDeckInfo();
        void draw().then(() => {
          if (restoreFocus && document.activeElement === document.body) topicToggle.focus({preventScroll: true});
        });
      };
      nav.append(button);
    }
    $('edit-cat').replaceChildren(...categories.map(category => new Option(category.name, category.id)));
    applyPersonal(personal);
    prepare();
    initialized = true;
  } catch {
    $('card-empty').textContent = '知识库读取失败，请刷新重试。';
  } finally {
    busy = false;
    updateControls();
  }
}

$('draw').onclick = draw;
enableSwipe($('card'));
$('flip').onclick = flipCard;
$('card').addEventListener('click', event => {
  if (event.target.closest('button,a,details') || window.getSelection()?.toString()) return;
  void flipCard(event);
});
$('edit-card').onclick = openEditor;
$('close-edit').onclick = () => editor.close();
editor.oncancel = event => { if (saving) event.preventDefault(); };
editor.onclose = () => {
  $('edit-token').value = '';
  for (const field of $('personal-fields').querySelectorAll('input,textarea')) field.value = '';
  resumeRefresh();
};
document.addEventListener('visibilitychange', refreshPersonal);
window.addEventListener('focus', refreshPersonal);
window.addEventListener('pageshow', event => { if (event.persisted) void refreshPersonal(); });
window.addEventListener('storage', event => {
  if (event.key === 'jianshi-box-logout' && (current?.personal || cloudState === 'connected')) location.reload();
});
$('add-source').onclick = () => createSourceRow().focus();
$('start-delete').onclick = () => confirmRemoval(true);
$('cancel-delete').onclick = () => confirmRemoval(false);
$('confirm-delete').onclick = () => changeCard('archive');
editForm.onsubmit = event => {
  event.preventDefault();
  if ($('delete-confirm').hidden) void changeCard('update');
};
void initialize();
