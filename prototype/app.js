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
  const accent = '#000';
  const quietZones = ['tide', 'screen', 'orbit', 'rays'].includes(effect)
    ? Array.from(document.querySelectorAll('header a, header label span, .intro > *, #status'), node => {
        const r = node.getBoundingClientRect();
        return {x: r.left - page.left + r.width / 2, y: r.top - top + r.height / 2,
          rx: r.width * .82 + 12, ry: r.height * 1.35 + 6};
      }) : [];
  // Let the browser composite the actual glyphs, SVG strokes and rounded
  // surfaces above the canvas. Their bounding boxes include transparent space.
  layer.replaceChildren(canvas);
  return {canvas, ctx, box, width, height, accent, quietZones};
}

// Dense patterns keep their silhouette and black pigment but use less ink
// near small type. Never cut rectangular holes or paint white over the print.
function softenPrint({ctx, quietZones}) {
  if (!quietZones.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (const {x, y, rx, ry} of quietZones) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const fade = ctx.createRadialGradient(0, 0, .57, 0, 0, 1);
    fade.addColorStop(0, 'rgba(0,0,0,.84)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  ctx.restore();
}

const ribbonColors = ['#3156ff', '#ff512c', '#7838ed', '#00a780', '#ec3275', '#ffc223'];
const prints = {
  ripple: drawRipples, rays: drawRays, screen: drawScreen,
  orbit: drawOrbit, tide: drawTide
};
const blackEffects = [...Object.keys(prints), 'pixel', 'bolt', 'flare'];
const remaining = [];
let lastEffect;

function nextEffect(requested) {
  if (requested === 'ribbon' || blackEffects.includes(requested)) return requested;
  if (lastEffect !== 'ribbon' && Math.random() < .05) return 'ribbon';
  // Draw without replacement. The rare confetti doesn't consume a print.
  if (remaining.length === 1 && remaining[0] === lastEffect) remaining.pop();
  if (!remaining.length) remaining.push(...blackEffects);
  const options = remaining.filter(name => name !== lastEffect);
  const pool = options.length ? options : remaining;
  const effect = pool[Math.floor(Math.random() * pool.length)];
  remaining.splice(remaining.indexOf(effect), 1);
  return effect;
}

// The card hides the vanishing point. Keep it in its visible part on tall answers.
function centerPrint({ctx, box, height}) {
  ctx.translate((box.l + box.r) / 2, (Math.max(0, box.t) + Math.min(height, box.b)) / 2);
}

function drawRays(scene, time) {
  const {ctx, width, height} = scene;
  centerPrint(scene);
  const count = width < 540 ? 84 : 132;
  const reach = 1 - (1 - time) ** 4;
  ctx.scale(width / 2, height / 2);
  ctx.rotate(.09 * reach);
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const widthAtTip = i % 7 === 0 ? .042 : i % 3 === 0 ? .016 : .005;
    const inner = .28 + .49 * Math.sin(i * 37) ** 2 + time ** 4;
    const outer = reach * (1.18 + .55 * Math.cos(i * 11) ** 2);
    if (outer > inner) {
      ctx.moveTo(inner, 0);
      ctx.lineTo(outer, -widthAtTip);
      ctx.lineTo(outer, widthAtTip);
    }
    ctx.rotate(2 * Math.PI / count);
  }
  ctx.fill();
}

function drawScreen({ctx, box, width, height}, time) {
  // A travelling band of halftone dots, staggered like an offset print.
  const step = Math.max(13, Math.round(width / 53));
  const wave = 1.32 * (1 - (1 - time) ** 1.7);
  ctx.beginPath();
  for (let y = 0, row = 0; y < height + step; y += step, row++) {
    const dy = Math.max(0, (box.t - y) / Math.max(1, box.t), (y - box.b) / Math.max(1, height - box.b));
    for (let x = row % 2 ? step / 2 : 0; x < width + step; x += step) {
      const dx = Math.max(0, (box.l - x) / Math.max(1, box.l), (x - box.r) / Math.max(1, width - box.r));
      if (!dx && !dy) continue;
      const delta = (Math.hypot(dx, dy) - wave) * 2;
      const radius = step * .48 * Math.max(0, 1 - delta * delta) ** 2;
      if (radius < .45) continue;
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  ctx.fill();
}

function drawOrbit(scene, time) {
  const {ctx, width, height} = scene;
  centerPrint(scene);
  const rise = 1 - (1 - time) ** 3;
  const scale = .52 + rise * .56;
  const unit = Math.min(width, height) / 570;
  // A tilted wire sculpture. Each satellite stays on its own ellipse.
  for (let i = 0; i < 13; i++) {
    const a = width * scale * (.54 + .06 * Math.sin(i * .42));
    const b = height * scale * (.26 + i * .014);
    const tilt = (i - 6) * .115 + (rise - .65) * 1.3;
    ctx.save();
    ctx.rotate(tilt);
    ctx.lineWidth = Math.max(1, unit * (i % 5 ? 1.4 : 5));
    ctx.beginPath();
    ctx.ellipse(0, 0, a, b, 0, 0, Math.PI * 2);
    ctx.stroke();
    if (i % 2 === 0) {
      const angle = i * 2.4 + rise * 4;
      ctx.beginPath();
      ctx.arc(a * Math.cos(angle), b * Math.sin(angle), unit * (i % 4 ? 10 : 17), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawTide({ctx, width, height, box}, time) {
  const unit = Math.min(width, height);
  const sweep = 1 - (1 - time) ** 2;
  for (const sign of [-1, 1]) {
    const gap = sign < 0 ? box.t : height - box.b;
    if (gap <= 0) continue;
    const edge = sign < 0 ? box.t : box.b;
    for (let i = 0; i < 19; i++) {
      const band = i / 18;
      ctx.beginPath();
      ctx.lineWidth = Math.max(1, unit * (.002 + .009 * Math.sin(band * Math.PI) ** 3));
      for (let x = -8; x <= width + 8; x += 5) {
        const phase = x / width * 7 + sign * sweep * 4;
        const swell = .19 * Math.sin(phase + band * 1.9) + .07 * Math.cos(2 * phase - band);
        const y = edge + sign * gap * (sweep * 1.14 + band * .75 - .52 + swell);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }
}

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
    const count = effect === 'bolt' ? 4 : effect === 'flare' ? 8 :
      Math.min(40, Math.ceil((end - start) / (effect === 'ribbon' ? 14 : 21)));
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
        color: effect === 'ribbon' ? ribbonColors[i % ribbonColors.length] : accent,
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
    } else if (effect === 'flare') {
      const radius = size * (variant === 0 ? 3.6 : 1.55) * Math.sin(Math.PI * p) ** .7;
      ctx.translate(dx * k, dy * k);
      ctx.rotate(direction * (p - .5) * 1.35);
      ctx.scale(radius * .78, radius);
      ctx.beginPath();
      ctx.moveTo(0, -1);
      for (let arm = 0; arm < 4; arm++) {
        ctx.bezierCurveTo(.08, -.21, .21, -.08, 1, 0);
        ctx.rotate(Math.PI / 2);
      }
      ctx.fill();
      if (variant === 0) {
        ctx.beginPath();
        ctx.arc(.88, -.62, .09, 0, Math.PI * 2);
        ctx.fill();
      }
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
  const effect = nextEffect(requested);
  const scene = backgroundScene(effect);
  if (!scene) return;
  lastEffect = effect;
  const print = prints[effect];
  const trails = print ? null : edgeTrails(scene, effect);
  const duration = effect === 'ribbon' ? 1550 : 1180;
  const start = performance.now();
  function frame(now) {
    if (!scene.canvas.isConnected) return;
    const time = Math.max(0, (now - start) / duration);
    if (time >= 1 || reducedMotion.matches) {
      scene.canvas.remove();
      return;
    }
    scene.ctx.clearRect(0, 0, scene.width, scene.height);
    scene.ctx.save();
    scene.ctx.lineCap = 'butt';
    scene.ctx.globalAlpha = Math.min(1, time * 9, (1 - time) * 3.4);
    if (print) print(scene, time);
    else drawTrails(scene.ctx, trails, effect, time);
    scene.ctx.restore();
    softenPrint(scene);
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
