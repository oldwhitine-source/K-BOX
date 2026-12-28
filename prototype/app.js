'use strict';

const $ = id => document.getElementById(id);
const editor = $('card-editor');
const editForm = $('edit-form');
const editFields = ['cat', 'title', 'concept', 'body', 'example', 'insight', 'difficulty'];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const seen = new Set();
let cards = [];
let categories = [];
let selected = 'all';
let current = null;
let busy = false;
let saving = false;
const readCards = new Set();
let showingAnswer = false;
let adminToken = '';

function render(card) {
  const category = categories.find(item => item.id === card.cat);
  $('category').textContent = category?.name || card.cat;
  for (const key of ['title', 'concept', 'body', 'example', 'insight', 'difficulty']) {
    $(key).textContent = card[key] || '';
  }
  $('example').hidden = !card.example;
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

function updateControls() {
  const available = new Set(cards.map(card => card.cat));
  for (const button of document.querySelectorAll('.filters button')) {
    const category = button.dataset.category;
    button.disabled = busy || (category !== 'all' && !available.has(category));
    button.classList.toggle('selected', category === selected);
    button.setAttribute('aria-pressed', String(category === selected));
  }
  $('draw').disabled = busy || !current;
  $('edit-card').disabled = busy || !current;
  $('flip').setAttribute('aria-disabled', String(busy || !current));
  $('card').setAttribute('aria-busy', String(busy));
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
  if (!pool.length && cards.length) {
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
  if (!current) {
    $('card-content').hidden = true;
    $('card').classList.remove('answer-side');
    $('card-empty').hidden = false;
    $('card-empty').textContent = '知识库暂时没有可抽取的卡片。';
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
  const accent = pick(inks.filter(color => color !== lastInk));
  // Keep the white space immediately behind type and translucent buttons clear.
  const masks = Array.from(document.querySelectorAll(
    'header a, header label, .intro > *, .filters button, #draw, #status'
  ), node => node.getBoundingClientRect());
  function protectContent() {
    for (const m of masks) ctx.clearRect(m.left - page.left - 7, m.top - top - 7, m.width + 14, m.height + 14);
    ctx.clearRect(box.l, box.t, rect.width, rect.height);
  }
  layer.replaceChildren(canvas);
  return {canvas, ctx, box, width, height, accent, protectContent};
}

// One ink per burst. Only the confetti rotates through the palette.
const inks = ['#3156ff', '#ff512c', '#7838ed', '#00a780', '#ec3275'];
const effects = ['ripple', 'ribbon', 'pixel', 'bolt'];
const pick = list => list[Math.floor(Math.random() * list.length)];
let lastEffect;
let lastInk;

function drawRipples({ctx, box, width, height, accent}, time) {
  const {l, r, t, b} = box;
  const unit = Math.min(width / 54, 24);
  ctx.strokeStyle = accent;
  // Alternating thick and hairline contours sweep past the viewport edges.
  const weights = [1.15, .15, .42, 1.5, .16];
  for (let i = 0; i < weights.length; i++) {
    const p = (time - i * .077) / .69;
    if (p <= 0 || p >= 1) continue;
    const k = 1 - (1 - p) ** 2;
    const dx = Math.max(l, 36) * 1.25 * k;
    const dy = Math.max(t, 42) * 1.23 * k;
    const w = r - l + dx + Math.max(width - r, 36) * 1.25 * k;
    const h = b - t + dy + Math.max(height - b, 42) * 1.23 * k;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(l - dx, t - dy, w, h, 24 + Math.min(w, h) * k * .42);
    else ctx.rect(l - dx, t - dy, w, h);
    ctx.lineWidth = unit * weights[i] * (1.15 - p * .7);
    ctx.globalAlpha = Math.min(1, p * 14, (1 - p) * 2.4);
    ctx.stroke();
  }
}

function edgeTrails({box, width, height, accent}, effect) {
  const {l, r, t, b} = box;
  const trails = [];
  for (let side = 0; side < 4; side++) {
    const horizontal = side < 2;
    const sign = side % 2 ? 1 : -1;
    const edge = [t, b, l, r][side];
    const gap = sign > 0 ? (horizontal ? height : width) - edge : edge;
    if (gap <= 0) continue;
    const start = horizontal ? l : Math.max(0, t);
    const end = horizontal ? r : Math.min(height, b);
    const count = effect === 'bolt' ? 4 : Math.min(30, Math.ceil((end - start) / 21));
    for (let i = 0; i < count; i++) {
      const u = (i + .15 + Math.random() * .7) / count;
      const at = start + (end - start) * u;
      const narrow = gap < 54;
      const drift = narrow ? (i % 2 ? 1 : -1) * (55 + Math.random() * 85)
        : (u - .5) * Math.min(520, gap * 1.6) + (Math.random() - .5) * 88;
      const reach = sign * gap * (.68 + Math.random() * .64);
      const dx = horizontal ? drift : reach;
      const dy = horizontal ? reach : drift;
      const size = (narrow ? 8 : width < 540 ? 13 : 19) * (.7 + Math.random() * .75);
      trails.push({
        x: horizontal ? at : edge, y: horizontal ? edge : at,
        dx, dy, size, angle: Math.atan2(dy, dx), delay: Math.random() * .16,
        color: effect === 'ribbon' ? inks[i % inks.length] : accent,
        variant: i % 3, direction: i % 2 ? 1 : -1
      });
    }
  }
  return trails;
}

function drawBolt(ctx, trail, p) {
  const {angle, dx, dy, size, direction, variant} = trail;
  const extend = 1 - (1 - Math.min(1, p * 2.4)) ** 3;
  const length = Math.hypot(dx, dy);
  ctx.rotate(angle);
  ctx.scale(length * extend, direction * Math.min(size * 1.6, length * .25));
  // Two slashes interlock, leaving a sharp notch and a separate speed line.
  ctx.translate(.23 * p * p, 0);
  ctx.beginPath();
  ctx.moveTo(-.09, -.7);
  ctx.lineTo(.64, -.38);
  ctx.lineTo(.49, .32);
  ctx.lineTo(1, -.25);
  ctx.lineTo(.27, 1);
  ctx.lineTo(.42, .12);
  ctx.lineTo(-.09, .7);
  ctx.closePath();
  if (variant !== 1) {
    ctx.moveTo(.16, -1.1);
    ctx.lineTo(.88, -.84);
    ctx.lineTo(.29, -.76);
  }
  ctx.fill();
}

function drawTrails(ctx, trails, effect, time) {
  for (const trail of trails) {
    const {x, y, size, dx, dy, delay, angle, color, variant, direction} = trail;
    const p = (time - delay) / .84;
    if (p <= 0 || p >= 1) continue;
    const k = 1 - (1 - p) ** 2;
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = Math.min(1, p * 13, (1 - p) * 2.6);
    ctx.translate(x, y);
    if (effect === 'bolt') {
      drawBolt(ctx, trail, p);
    } else if (effect === 'pixel') {
      // Snap to a shared grid so the burst reads as blocks, not dots.
      const grid = size < 10 ? 7 : 12;
      const snap = value => Math.round(value / grid) * grid;
      ctx.translate(snap(x + dx * k) - x, snap(y + dy * k) - y);
      const n = size > 18 ? 2 : 1;
      ctx.fillRect(0, 0, grid * n, grid * n);
      if (variant === 0) {
        ctx.fillRect(-grid, 0, grid, grid);
        ctx.fillRect(0, -grid, grid, grid);
        ctx.fillRect(n * grid, 0, grid, grid);
        ctx.fillRect(0, n * grid, grid, grid);
      } else if (variant === 1) {
        ctx.fillRect(-grid * 2, -grid, grid, grid);
      }
    } else {
      ctx.translate(dx * k, dy * k + 45 * p * p);
      ctx.rotate(angle + direction * (variant * .65 + 4 * p * p));
      const length = size * (3.4 - 1.6 * p);
      const depth = size * (.17 + .38 * Math.abs(Math.cos(p * 7 + variant)));
      ctx.transform(1, 0, -.6, 1, 0, 0);
      ctx.fillRect(-length / 2, -depth / 2, length, depth);
    }
    ctx.restore();
  }
}

function playFlipEffect() {
  const requested = $('preview-effect')?.value;
  const effect = effects.includes(requested) ? requested : pick(effects.filter(name => name !== lastEffect));
  const scene = backgroundScene(effect);
  if (!scene) return;
  lastEffect = effect;
  if (effect !== 'ribbon') lastInk = scene.accent;
  const trails = effect === 'ripple' ? null : edgeTrails(scene, effect);
  const start = performance.now();
  function frame(now) {
    if (!scene.canvas.isConnected) return;
    const time = (now - start) / 1180;
    if (time >= 1 || reducedMotion.matches) {
      scene.canvas.remove();
      return;
    }
    scene.ctx.clearRect(0, 0, scene.width, scene.height);
    if (trails) drawTrails(scene.ctx, trails, effect, time);
    else drawRipples(scene, time);
    scene.protectContent();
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
    if (!current || busy || editor.open || event.target.closest('button:not(#flip),a,details')) return;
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
  $('edit-fields').hidden = value;
  $('edit-actions').hidden = value;
  $('delete-confirm').hidden = !value;
  if (editor.open) $(value ? 'cancel-delete' : 'start-delete').focus();
}

function openEditor() {
  if (busy || !current) return;
  $('flip-effect').replaceChildren();
  confirmRemoval(false);
  for (const key of editFields) $('edit-' + key).value = current[key] || '';
  $('edit-tags').value = (current.tags || []).join('，');
  $('edit-sources').replaceChildren();
  $('add-source').disabled = false;
  for (const source of current.sources || []) createSourceRow(source);
  $('edit-extra').open = false;
  $('edit-access').hidden = Boolean(adminToken);
  $('edit-token').value = '';
  $('edit-status').textContent = '';
  editor.showModal();
  $('edit-title').focus();
}

async function changeCard(action) {
  if (saving || !editor.open || !current) return;
  const token = adminToken || $('edit-token').value.trim();
  if (!token) {
    $('edit-status').textContent = '请输入管理员口令。';
    $('edit-token').focus();
    return;
  }
  const payload = {action, id: current.id, baseVersion: current.version};
  if (action === 'update') {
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
  $('edit-status').textContent = action === 'archive' ? '正在删除…' : '正在保存…';
  const controls = ['close-edit', 'start-delete', 'cancel-delete', 'confirm-delete', 'save-edit', 'edit-token'];
  controls.forEach(id => { $(id).disabled = true; });
  try {
    const response = await fetch('/api/admin/card', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token},
      body: JSON.stringify(payload)
    });
    const saved = await response.json();
    if (!response.ok) {
      if (response.status === 401) {
        adminToken = '';
        $('edit-access').hidden = false;
        $('edit-token').value = '';
      }
      $('edit-status').textContent = saved.error || '操作未完成，请重试。';
      return;
    }
    adminToken = token;
    if (action === 'archive') {
      cards = cards.filter(card => card.id !== saved.id);
      seen.delete(saved.id);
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
    $('edit-fields').disabled = false;
    controls.forEach(id => { $(id).disabled = false; });
    if (!$('edit-access').hidden && !$('edit-token').value) $('edit-token').focus();
  }
}

async function initialize() {
  busy = true;
  updateControls();
  try {
    const responses = await Promise.all([fetch('/api/cards'), fetch('/api/categories')]);
    if (responses.some(response => !response.ok)) throw new Error('读取失败');
    [cards, categories] = await Promise.all(responses.map(response => response.json()));
    const nav = document.querySelector('.filters');
    for (const category of [{id: 'all', name: '随便看看'}, ...categories]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'glass';
      button.dataset.category = category.id;
      if (category.accent) {
        const dot = document.createElement('i');
        dot.className = 'dot';
        dot.style.background = `rgb(${category.accent})`;
        button.append(dot);
      }
      button.append(category.name);
      button.onclick = () => {
        if (busy || selected === category.id) return;
        selected = category.id;
        void draw();
      };
      nav.append(button);
    }
    $('edit-cat').replaceChildren(...categories.map(category => new Option(category.name, category.id)));
    prepare();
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
editor.onclose = () => { $('edit-token').value = ''; };
$('add-source').onclick = () => createSourceRow().focus();
$('start-delete').onclick = () => confirmRemoval(true);
$('cancel-delete').onclick = () => confirmRemoval(false);
$('confirm-delete').onclick = () => changeCard('archive');
editForm.onsubmit = event => {
  event.preventDefault();
  if ($('delete-confirm').hidden) void changeCard('update');
};
void initialize();
