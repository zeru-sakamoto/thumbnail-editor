/* Zeru Thumbnails: layered thumbnail editor with 3D Minecraft skins.
   Layout files (.thumb.json) hold all settings plus images as data URLs. See README.md.
   File access goes through platform.js (Tauri commands, or browser fallbacks). */
import { SkinViewer } from 'skinview3d';
import { writePsd } from 'ag-psd';
import * as platform from './platform.js';
import { icon, hydrateIcons, LAYER_ICON } from './icons.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const rad = (d) => d * Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const FORMATS = {
  youtube: { w: 1280, h: 720, label: 'YouTube 1280×720' },
  vertical: { w: 1080, h: 1920, label: 'Shorts / TikTok 1080×1920' },
};
const SWATCHES = ['#060C11', '#132637', '#84C3EC', '#C5C5D3', '#FFFEF4', '#FFFFFF', '#FF4D4D', '#FFD23F', '#55D66B'];
const FONTS = ['Superstar', 'Monocraft', 'Segoe UI Black', 'Impact', 'Arial Black'];
const SK = 1200;             // skin render size (square, px); drawn at half size => 600×600 local units
const SKH = SK / 2;

const POSE_KEYS = [
  ['bodyYaw', 'Body turn', -180, 180], ['bodyPitch', 'Body tilt', -60, 60], ['bodyRoll', 'Body lean', -45, 45],
  ['headYaw', 'Head turn', -80, 80], ['headPitch', 'Head up/down', -60, 60],
  ['rArmFwd', 'R arm fwd', -180, 180], ['rArmOut', 'R arm out', -30, 180],
  ['lArmFwd', 'L arm fwd', -180, 180], ['lArmOut', 'L arm out', -30, 180],
  ['rLegFwd', 'R leg fwd', -90, 90], ['lLegFwd', 'L leg fwd', -90, 90],
];
const LIMBS = ['headYaw', 'headPitch', 'rArmFwd', 'rArmOut', 'lArmFwd', 'lArmOut', 'rLegFwd', 'lLegFwd'];
const POSES = {
  stand: {},
  walk: { rArmFwd: 30, lArmFwd: -30, rLegFwd: -30, lLegFwd: 30 },
  run: { rArmFwd: -60, lArmFwd: 70, rLegFwd: 55, lLegFwd: -50, bodyPitch: 8 },
  wave: { rArmOut: 150, headYaw: -10, headPitch: 5 },
  cheer: { rArmOut: 150, lArmOut: 150, headPitch: 15 },
  shocked: { rArmFwd: 70, rArmOut: 35, lArmFwd: 70, lArmOut: 35, headPitch: 8 },
  point: { rArmFwd: 90, headYaw: -15 },
  thinking: { rArmFwd: 120, rArmOut: -20, headPitch: 10, headYaw: 15 },
  facepalm: { rArmFwd: 150, rArmOut: -15, headPitch: -15 },
  tpose: { rArmOut: 90, lArmOut: 90 },
};

/* ---------------- document ---------------- */

let doc = newDoc();
let selId = null;
let dirty = false;
let filePath = null;      // path of the open layout file (Tauri), used by Save
const lastDir = { get: () => localStorage.getItem('lastDir') || '', set: (p) => { if (p) localStorage.setItem('lastDir', platform.dirOf(p)); } };
let uid = 0;
const nid = (p = 'L') => p + Date.now().toString(36) + (uid++).toString(36);
const W = () => FORMATS[doc.format].w;
const H = () => FORMATS[doc.format].h;

function newDoc(format = 'youtube') {
  return { app: 'zeru-thumbnail-editor', version: 1, name: 'untitled', format, assets: {}, layers: [] };
}

function defaults(type) {
  const base = {
    id: nid(), type, name: type[0].toUpperCase() + type.slice(1), visible: true, locked: false,
    x: W() / 2, y: H() / 2, scale: 1, rotation: 0, opacity: 1, flipX: false,
    shadow: { on: false, color: '#060C11', opacity: 0.6, blur: 20, dx: 8, dy: 8 },
    glow: { on: false, color: '#84C3EC', size: 30 },
    outline: { on: false, color: '#060C11', width: 8 },
  };
  switch (type) {
    case 'image': return { ...base, name: 'Image', asset: null, brightness: 100, contrast: 100, saturate: 100, blur: 0 };
    case 'skin': return {
      ...base, name: 'Skin', asset: null, model: 'auto-detect', outerLayer: true,
      pose: { bodyYaw: 25, bodyPitch: 0, bodyRoll: 0, headYaw: 0, headPitch: 0, rArmFwd: 0, rArmOut: 0, lArmFwd: 0, lArmOut: 0, rLegFwd: 0, lLegFwd: 0 },
      fov: 40, zoom: 0.9, ambient: 1, light: 1,
      shadow: { ...base.shadow, on: true, dx: 0, dy: 10, blur: 30 },
    };
    case 'text': return {
      ...base, name: 'Text', text: 'YOUR TEXT', font: 'Superstar', size: 130, color: '#FFFEF4',
      strokeColor: '#060C11', strokeWidth: 10, align: 'center', lineHeight: 1.0, letterSpacing: 0, uppercase: true,
      extrude: { on: true, color: '#132637', depth: 10 },
      box: { on: false, color: '#84C3EC', opacity: 1, pad: 20 },
      shadow: { ...base.shadow, on: true },
    };
    case 'fill': return { ...base, name: 'Fill', mode: 'solid', color: '#132637', side: 'bottom', size: 45 };
  }
  throw new Error('Unknown layer type ' + type);
}

function deepMerge(a, b) {
  const out = { ...a };
  for (const k in b) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') out[k] = deepMerge(a[k], b[k]);
    else if (b[k] !== undefined) out[k] = b[k];
  }
  return out;
}
const normalize = (L) => deepMerge(defaults(L.type), L);
const sel = () => doc.layers.find((l) => l.id === selId) || null;
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };
function rgba(hex, a = 1) {
  const n = parseInt(String(hex).replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ---------------- history ---------------- */

let hist = [], fut = [];
const snap = () => JSON.stringify({ name: doc.name, format: doc.format, layers: doc.layers });
function commit() {
  const s = snap();
  if (hist[hist.length - 1] === s) return;
  hist.push(s); if (hist.length > 150) hist.shift();
  fut = [];
  if (hist.length > 1) setDirty(true);
}
function restore(s) {
  const o = JSON.parse(s);
  doc.name = o.name; doc.format = o.format; doc.layers = o.layers;
  if (!sel()) selId = null;
  setDirty(true); buildAll();
}
function undo() { if (hist.length < 2) return; fut.push(hist.pop()); restore(hist[hist.length - 1]); }
function redo() { if (!fut.length) return; const s = fut.pop(); hist.push(s); restore(s); }
let commitTimer = 0;
const commitSoon = () => { clearTimeout(commitTimer); commitTimer = setTimeout(commit, 400); };

function setDirty(v) { dirty = v; platform.setWindowTitle((v ? '• ' : '') + (filePath ? platform.fileName(filePath) : doc.name || 'untitled') + ' · Zeru Thumbnails'); }
platform.guardClose(() => dirty);
const status = (m) => { $('#status').textContent = m; };

/* ---------------- images ---------------- */

const imgCache = new Map(); // src -> {img, ready}
function imgFor(asset) {
  const src = doc.assets[asset];
  if (!src) return null;
  let e = imgCache.get(src);
  if (!e) {
    const img = new Image();
    e = { img, ready: false };
    img.onload = () => { e.ready = true; requestDraw(); };
    img.onerror = () => status('An image failed to load.');
    img.src = src;
    imgCache.set(src, e);
  }
  return e.ready ? e.img : null;
}
function loadImg(src) {
  return new Promise((res, rej) => {
    const e = imgCache.get(src);
    if (e && e.ready) return res(e.img);
    const img = new Image();
    img.onload = () => { imgCache.set(src, { img, ready: true }); res(img); };
    img.onerror = () => rej(new Error('image failed to load'));
    img.src = src;
  });
}
function addAsset(dataUrl) {
  for (const [k, v] of Object.entries(doc.assets)) if (v === dataUrl) return k;
  const id = nid('a');
  doc.assets[id] = dataUrl;
  return id;
}
const readFile = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });

function canvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }

const outlineCache = new Map();
function makeOutline(src, color, width) {
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  const pad = Math.ceil(width) + 1;
  const sil = canvas(w, h), s = sil.getContext('2d');
  s.drawImage(src, 0, 0); s.globalCompositeOperation = 'source-in'; s.fillStyle = color; s.fillRect(0, 0, w, h);
  const out = canvas(w + pad * 2, h + pad * 2), o = out.getContext('2d');
  const n = 24;
  for (let r = width; r > 0; r -= Math.max(1, width / 3)) {
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; o.drawImage(sil, pad + Math.cos(a) * r, pad + Math.sin(a) * r); }
  }
  o.drawImage(src, pad, pad);
  return { canvas: out, pad };
}
function imageOutline(L, img) {
  const key = `${L.asset}|${L.outline.color}|${L.outline.width}`;
  let o = outlineCache.get(key);
  if (!o) { o = makeOutline(img, L.outline.color, L.outline.width); outlineCache.set(key, o); }
  return o;
}

/* ---------------- skins ---------------- */

let viewer = null, baseLight = null;
function getViewer() {
  if (viewer) return viewer;
  viewer = new SkinViewer({
    canvas: document.createElement('canvas'), width: SK, height: SK, pixelRatio: 1,
    preserveDrawingBuffer: true, renderPaused: true, enableControls: false,
  });
  viewer.fxaaPass.enabled = false;   // keep the background transparent; we downsample 2× instead
  viewer.background = null;
  viewer.autoRotate = false;
  viewer.animation = null;
  baseLight = { amb: viewer.globalLight.intensity, cam: viewer.cameraLight.intensity };
  return viewer;
}
const skinCache = new Map();   // layer id -> {key, pending, canvas, pad, trim}
let skinQueue = Promise.resolve();
const skinKey = (L) => JSON.stringify([doc.assets[L.asset] ? L.asset : null, L.model, L.outerLayer, L.pose, L.fov, L.zoom, L.ambient, L.light, L.outline]);

function ensureSkin(L) {
  if (!L.asset || !doc.assets[L.asset]) return;
  const k = skinKey(L);
  const e = skinCache.get(L.id) || {};
  if (e.key === k || e.pending === k) return;
  e.pending = k;
  skinCache.set(L.id, e);
  const snapshot = JSON.parse(JSON.stringify(L));
  skinQueue = skinQueue.then(() => renderSkin(snapshot, k)).catch((err) => { console.error(err); status('Skin render failed: ' + err.message); });
}

async function renderSkin(L, k) {
  const e = skinCache.get(L.id);
  if (!e || e.pending !== k) return;
  const img = await loadImg(doc.assets[L.asset]);
  const v = getViewer();
  v.loadSkin(img, { model: L.model || 'auto-detect' });
  const p = v.playerObject, s = p.skin, P = L.pose;
  s.setOuterLayerVisible(L.outerLayer !== false);
  p.rotation.set(rad(P.bodyPitch), rad(P.bodyYaw), rad(P.bodyRoll));
  s.head.rotation.set(-rad(P.headPitch), rad(P.headYaw), 0);
  s.rightArm.rotation.set(-rad(P.rArmFwd), 0, -rad(P.rArmOut));
  s.leftArm.rotation.set(-rad(P.lArmFwd), 0, rad(P.lArmOut));
  s.rightLeg.rotation.set(-rad(P.rLegFwd), 0, 0);
  s.leftLeg.rotation.set(-rad(P.lLegFwd), 0, 0);
  v.fov = L.fov; v.zoom = L.zoom;
  v.globalLight.intensity = baseLight.amb * L.ambient;
  v.cameraLight.intensity = baseLight.cam * L.light;
  v.render();
  const raw = canvas(SK, SK);
  raw.getContext('2d').drawImage(v.canvas, 0, 0);
  const trim = trimBox(raw);
  let out = raw, pad = 0;
  if (L.outline.on && L.outline.width > 0) { const o = makeOutline(raw, L.outline.color, L.outline.width * 2); out = o.canvas; pad = o.pad; }
  const cur = skinCache.get(L.id);
  if (!cur || cur.pending !== k) return;
  Object.assign(cur, { key: k, pending: null, canvas: out, pad, trim, ow: L.outline.on ? L.outline.width : 0 });
  requestDraw();
}
function trimBox(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      if (d[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
async function settleSkins() {
  doc.layers.filter((l) => l.type === 'skin').forEach(ensureSkin);
  await skinQueue;
}

/* ---------------- drawing ---------------- */

const mctx = canvas(1, 1).getContext('2d');
function textMetrics(L) {
  const raw = L.uppercase ? L.text.toUpperCase() : L.text;
  const lines = raw.split('\n');
  mctx.font = `${L.size}px "${L.font}"`;
  mctx.letterSpacing = `${L.letterSpacing}px`;
  const widths = lines.map((t) => mctx.measureText(t).width);
  const lineH = L.size * L.lineHeight;
  return { lines, widths, w: Math.max(1, ...widths), h: lineH * lines.length, lineH };
}

function drawText(ctx, L) {
  const m = textMetrics(L);
  ctx.font = `${L.size}px "${L.font}"`;
  ctx.letterSpacing = `${L.letterSpacing}px`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = L.align;
  ctx.lineJoin = 'miter'; ctx.miterLimit = 2;
  const ax = L.align === 'left' ? -m.w / 2 : L.align === 'right' ? m.w / 2 : 0;
  const each = (fn, ox = 0, oy = 0) => m.lines.forEach((t, i) => fn(t, ax + ox, -m.h / 2 + m.lineH * (i + 0.5) + oy));
  const noShadow = () => { ctx.shadowColor = 'rgba(0,0,0,0)'; };
  if (L.box.on) {
    const p = L.box.pad + L.strokeWidth;
    ctx.fillStyle = rgba(L.box.color, L.box.opacity);
    ctx.fillRect(-m.w / 2 - p, -m.h / 2 - p, m.w + p * 2, m.h + p * 2);
    noShadow();
  }
  const strokeFill = (color, ox, oy) => {
    if (L.strokeWidth > 0) { ctx.lineWidth = L.strokeWidth * 2; ctx.strokeStyle = L.strokeColor; each((t, x, y) => ctx.strokeText(t, x, y), ox, oy); }
    ctx.fillStyle = color; each((t, x, y) => ctx.fillText(t, x, y), ox, oy);
  };
  if (L.extrude.on && L.extrude.depth > 0) {
    for (let d = L.extrude.depth; d >= 1; d--) {
      if (L.strokeWidth > 0) { ctx.lineWidth = L.strokeWidth * 2; ctx.strokeStyle = L.strokeColor; each((t, x, y) => ctx.strokeText(t, x, y), d, d); }
      noShadow();
    }
    for (let d = L.extrude.depth; d >= 1; d--) { ctx.fillStyle = L.extrude.color; each((t, x, y) => ctx.fillText(t, x, y), d, d); noShadow(); }
  }
  strokeFill(L.color, 0, 0);
}

function drawFill(ctx, L) {
  const w = W(), h = H();
  if (L.mode === 'solid') { ctx.fillStyle = L.color; ctx.fillRect(0, 0, w, h); return; }
  if (L.mode === 'vignette') {
    const R = Math.hypot(w, h) / 2;
    const g = ctx.createRadialGradient(w / 2, h / 2, R * (1 - L.size / 100), w / 2, h / 2, R);
    g.addColorStop(0, rgba(L.color, 0)); g.addColorStop(1, rgba(L.color, 1));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); return;
  }
  const f = L.size / 100;
  const coords = { bottom: [0, h, 0, h * (1 - f)], top: [0, 0, 0, h * f], left: [0, 0, w * f, 0], right: [w, 0, w * (1 - f), 0] }[L.side];
  const g = ctx.createLinearGradient(...coords);
  g.addColorStop(0, rgba(L.color, 1)); g.addColorStop(1, rgba(L.color, 0));
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}

function painter(L) {
  if (L.type === 'image') {
    const img = imgFor(L.asset); if (!img) return null;
    if (L.outline.on && L.outline.width > 0) {
      const o = imageOutline(L, img);
      return (ctx) => ctx.drawImage(o.canvas, -img.naturalWidth / 2 - o.pad, -img.naturalHeight / 2 - o.pad);
    }
    return (ctx) => ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  }
  if (L.type === 'skin') {
    ensureSkin(L);
    const e = skinCache.get(L.id); if (!e || !e.canvas) return null;
    const s = (SK + e.pad * 2) / 2;
    return (ctx) => ctx.drawImage(e.canvas, -s / 2, -s / 2, s, s);
  }
  if (L.type === 'text') return (ctx) => drawText(ctx, L);
  return null;
}

function drawLayer(ctx, L) {
  ctx.save();
  ctx.globalAlpha = L.opacity;
  if (L.type === 'fill') { drawFill(ctx, L); ctx.restore(); return; }
  const paint = painter(L);
  if (!paint) { ctx.restore(); return; }
  ctx.translate(L.x, L.y);
  ctx.rotate(rad(L.rotation));
  ctx.scale(L.flipX ? -L.scale : L.scale, L.scale);
  if (L.type === 'image' && (L.brightness !== 100 || L.contrast !== 100 || L.saturate !== 100 || L.blur > 0)) {
    ctx.filter = `brightness(${L.brightness}%) contrast(${L.contrast}%) saturate(${L.saturate}%)` + (L.blur > 0 ? ` blur(${L.blur}px)` : '');
  }
  if (L.glow.on && L.glow.size > 0) {
    ctx.save();
    ctx.shadowColor = L.glow.color; ctx.shadowBlur = L.glow.size; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
    paint(ctx); ctx.shadowColor = L.glow.color; paint(ctx);
    ctx.restore();
  }
  if (L.shadow.on) {
    ctx.shadowColor = rgba(L.shadow.color, L.shadow.opacity); ctx.shadowBlur = L.shadow.blur;
    ctx.shadowOffsetX = L.shadow.dx; ctx.shadowOffsetY = L.shadow.dy;
  }
  paint(ctx);
  ctx.restore();
}
function renderLayers(ctx) { for (const L of doc.layers) if (L.visible) drawLayer(ctx, L); }

function localBox(L) {
  if (L.type === 'image') {
    const img = imgFor(L.asset); if (!img) return null;
    const o = L.outline.on ? L.outline.width : 0;
    return { x: -img.naturalWidth / 2 - o, y: -img.naturalHeight / 2 - o, w: img.naturalWidth + o * 2, h: img.naturalHeight + o * 2 };
  }
  if (L.type === 'skin') {
    const e = skinCache.get(L.id);
    if (!e || !e.trim) return { x: -150, y: -280, w: 300, h: 560 };
    const t = e.trim, o = e.ow || 0;
    return { x: (t.x - SK / 2) / 2 - o, y: (t.y - SK / 2) / 2 - o, w: t.w / 2 + o * 2, h: t.h / 2 + o * 2 };
  }
  if (L.type === 'text') {
    const m = textMetrics(L);
    const p = L.strokeWidth + (L.box.on ? L.box.pad : 0);
    const ex = L.extrude.on ? L.extrude.depth : 0;
    return { x: -m.w / 2 - p, y: -m.h / 2 - p, w: m.w + p * 2 + ex, h: m.h + p * 2 + ex };
  }
  return null;
}
function toLocal(L, px, py) {
  const dx = px - L.x, dy = py - L.y, r = -rad(L.rotation);
  const x = dx * Math.cos(r) - dy * Math.sin(r), y = dx * Math.sin(r) + dy * Math.cos(r);
  return { x: x / (L.flipX ? -L.scale : L.scale), y: y / L.scale };
}
function hitTest(px, py) {
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const L = doc.layers[i];
    if (!L.visible || L.locked) continue;
    const b = localBox(L); if (!b) continue;
    const p = toLocal(L, px, py);
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return L;
  }
  return null;
}

/* ---------------- view ---------------- */

const view = $('#view'), vctx = view.getContext('2d');
let drawPending = false, guides = null;
function requestDraw() { if (drawPending) return; drawPending = true; requestAnimationFrame(() => { drawPending = false; drawView(); }); }

function fitView() {
  const st = $('#stage'), small = $('#small').checked;
  const aw = st.clientWidth - 32, ah = st.clientHeight - 32;
  let k = Math.min(aw / W(), ah / H());
  if (small) k = Math.min(k, (doc.format === 'youtube' ? 360 : 220) / W());
  view.style.width = Math.floor(W() * k) + 'px';
  view.style.height = Math.floor(H() * k) + 'px';
}
new ResizeObserver(() => { fitView(); }).observe($('#stage'));

function drawView() {
  if (view.width !== W() || view.height !== H()) { view.width = W(); view.height = H(); fitView(); }
  const c = vctx;
  c.save();
  c.fillStyle = '#1b2733'; c.fillRect(0, 0, W(), H());
  c.fillStyle = '#22303d';
  for (let y = 0; y < H(); y += 40) for (let x = (y / 40) % 2 ? 40 : 0; x < W(); x += 80) c.fillRect(x, y, 40, 40);
  c.restore();
  renderLayers(c);
  const px = W() / Math.max(1, view.clientWidth);   // doc px per screen px
  if ($('#safe').checked) drawSafeZones(c, px);
  if (guides) {
    c.save(); c.strokeStyle = '#FF4DFF'; c.lineWidth = px; c.setLineDash([6 * px, 4 * px]);
    if (guides.x) { c.beginPath(); c.moveTo(W() / 2, 0); c.lineTo(W() / 2, H()); c.stroke(); }
    if (guides.y) { c.beginPath(); c.moveTo(0, H() / 2); c.lineTo(W(), H() / 2); c.stroke(); }
    c.restore();
  }
  const L = sel();
  if (L && L.visible) {
    const b = localBox(L);
    if (b) {
      c.save();
      c.translate(L.x, L.y); c.rotate(rad(L.rotation));
      const sx = L.flipX ? -L.scale : L.scale;
      c.strokeStyle = '#84C3EC'; c.lineWidth = 2 * px; c.setLineDash([8 * px, 5 * px]);
      const xs = [b.x * sx, (b.x + b.w) * sx];
      c.strokeRect(Math.min(...xs), b.y * L.scale, Math.abs(b.w * sx), b.h * L.scale);
      c.restore();
    }
  }
}

function drawSafeZones(c, px) {
  const zones = doc.format === 'youtube'
    ? [{ x: W() - 190, y: H() - 64, w: 182, h: 56, t: 'video length' }, { x: W() - 64, y: 8, w: 56, h: 116, t: '' }]
    : [{ x: 0, y: 0, w: W(), h: 210, t: 'top bar' }, { x: W() - 160, y: 620, w: 160, h: 880, t: 'buttons' }, { x: 0, y: H() - 430, w: W() - 160, h: 430, t: 'caption / name' }];
  c.save();
  c.fillStyle = 'rgba(255,60,60,0.16)'; c.strokeStyle = 'rgba(255,90,90,0.7)'; c.lineWidth = px;
  c.font = `${12 * px}px "Segoe UI", sans-serif`; c.textBaseline = 'top';
  for (const z of zones) {
    c.fillRect(z.x, z.y, z.w, z.h); c.strokeRect(z.x, z.y, z.w, z.h);
    if (z.t) { c.fillStyle = 'rgba(255,200,200,0.9)'; c.fillText(z.t, z.x + 4 * px, z.y + 4 * px); c.fillStyle = 'rgba(255,60,60,0.16)'; }
  }
  c.restore();
}

function evPt(e) {
  const r = view.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W() / r.width, y: (e.clientY - r.top) * H() / r.height };
}
let drag = null;
view.addEventListener('pointerdown', (e) => {
  const p = evPt(e);
  const L = hitTest(p.x, p.y);
  select(L ? L.id : null);
  if (L) { drag = { id: L.id, sx: p.x, sy: p.y, ox: L.x, oy: L.y, moved: false }; view.setPointerCapture(e.pointerId); }
});
view.addEventListener('pointermove', (e) => {
  const p = evPt(e);
  if (!drag) { view.style.cursor = hitTest(p.x, p.y) ? 'move' : 'default'; return; }
  const L = sel(); if (!L) return;
  let nx = drag.ox + p.x - drag.sx, ny = drag.oy + p.y - drag.sy;
  const snapD = 10 * W() / view.clientWidth;
  guides = { x: false, y: false };
  if (!e.altKey) {
    if (Math.abs(nx - W() / 2) < snapD) { nx = W() / 2; guides.x = true; }
    if (Math.abs(ny - H() / 2) < snapD) { ny = H() / 2; guides.y = true; }
  }
  L.x = Math.round(nx); L.y = Math.round(ny); drag.moved = true;
  syncFields(); requestDraw();
});
view.addEventListener('pointerup', () => { if (drag && drag.moved) commit(); drag = null; guides = null; requestDraw(); });
view.addEventListener('wheel', (e) => {
  const L = sel(); if (!L || L.type === 'fill' || L.locked) return;
  e.preventDefault();
  const d = e.deltaY || e.deltaX;
  if (e.shiftKey) L.rotation = Math.round((L.rotation + (d > 0 ? 2 : -2)) * 10) / 10;
  else L.scale = clamp(L.scale * (d > 0 ? 1 / 1.05 : 1.05), 0.02, 20);
  syncFields(); requestDraw(); commitSoon();
}, { passive: false });

/* ---------------- layers panel ---------------- */

function select(id) { selId = id; buildLayers(); buildProps(); requestDraw(); }

function buildLayers() {
  const ul = $('#layers'); ul.innerHTML = '';
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const L = doc.layers[i];
    const eye = el('button', { title: L.visible ? 'Hide layer' : 'Show layer', className: L.visible ? '' : 'off' }, icon(L.visible ? 'eye' : 'eye-off'));
    eye.onclick = (ev) => { ev.stopPropagation(); L.visible = !L.visible; commit(); buildLayers(); requestDraw(); };
    const lock = el('button', { title: L.locked ? 'Unlock layer' : 'Lock layer (cannot be clicked on the canvas)', className: L.locked ? '' : 'off' }, icon(L.locked ? 'lock' : 'unlock'));
    lock.onclick = (ev) => { ev.stopPropagation(); L.locked = !L.locked; commit(); buildLayers(); };
    const li = el('li', { className: L.id === selId ? 'sel' : '' }, eye, lock, el('span', { className: 'nm', textContent: L.name }), el('span', { className: 'ty', title: L.type }, icon(LAYER_ICON[L.type])));
    li.onclick = () => select(L.id);
    ul.append(li);
  }
}
function moveLayer(dir) {
  const i = doc.layers.findIndex((l) => l.id === selId); const j = i + dir;
  if (i < 0 || j < 0 || j >= doc.layers.length) return;
  [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]];
  commit(); buildLayers(); requestDraw();
}
function duplicate() {
  const L = sel(); if (!L) return;
  const c = JSON.parse(JSON.stringify(L)); c.id = nid(); c.name = L.name + ' copy';
  if (c.type !== 'fill') { c.x += 30; c.y += 30; }
  doc.layers.splice(doc.layers.indexOf(L) + 1, 0, c);
  commit(); select(c.id);
}
function removeLayer() {
  const i = doc.layers.findIndex((l) => l.id === selId); if (i < 0) return;
  doc.layers.splice(i, 1); skinCache.delete(selId);
  commit(); select(doc.layers[Math.min(i, doc.layers.length - 1)]?.id || null);
}
$('#lUp').onclick = () => moveLayer(1);
$('#lDown').onclick = () => moveLayer(-1);
$('#lDup').onclick = duplicate;
$('#lDel').onclick = removeLayer;

function insertLayer(L, bottom = false) {
  if (bottom) doc.layers.unshift(L); else doc.layers.push(L);
  commit(); select(L.id);
}
async function addImage(dataUrl, name = 'Image') {
  const img = await loadImg(dataUrl);
  const L = defaults('image'); L.asset = addAsset(dataUrl); L.name = name;
  const big = img.naturalWidth >= W() * 0.6 && img.naturalHeight >= H() * 0.6;
  if (big) { L.scale = Math.max(W() / img.naturalWidth, H() / img.naturalHeight); L.name = name || 'Background'; L.locked = false; }
  else L.scale = Math.min(1, (W() * 0.5) / img.naturalWidth);
  insertLayer(L, big);
  status(big ? 'Added as background (bottom layer, covering the canvas).' : 'Image added.');
}
async function addSkin(dataUrl, name = 'Skin') {
  const img = await loadImg(dataUrl);
  if (img.naturalWidth !== 64 || (img.naturalHeight !== 64 && img.naturalHeight !== 32)) status('Warning: Minecraft skins are 64×64 (or 64×32). This image is ' + img.naturalWidth + '×' + img.naturalHeight + '.');
  const L = defaults('skin'); L.asset = addAsset(dataUrl); L.name = name;
  // a standing model is ~520 local units tall at scale 1
  L.scale = Math.round(((H() * (doc.format === 'youtube' ? 0.8 : 0.45)) / 520) * 100) / 100;
  L.x = doc.format === 'youtube' ? Math.round(W() * 0.74) : Math.round(W() / 2);
  L.y = doc.format === 'youtube' ? Math.round(H() * 0.56) : Math.round(H() * 0.6);
  insertLayer(L);
}
function addText() {
  const L = defaults('text');
  if (doc.format === 'youtube') { L.x = Math.round(W() * 0.33); L.y = Math.round(H() * 0.25); }
  else { L.y = Math.round(H() * 0.2); L.size = 140; }
  insertLayer(L);
}
function addFill() {
  const L = defaults('fill');
  const hasFill = doc.layers.some((l) => l.type === 'fill');
  if (hasFill || doc.layers.some((l) => l.type === 'image')) { L.mode = 'fade'; L.color = '#060C11'; L.opacity = 0.85; L.name = 'Fade'; insertLayer(L); }
  else { L.name = 'Background color'; insertLayer(L, true); }
}
document.querySelectorAll('[data-add]').forEach((b) => {
  b.onclick = () => {
    const t = b.dataset.add;
    if (t === 'image') pickAndAdd(false);
    else if (t === 'skin') pickAndAdd(true);
    else if (t === 'text') addText();
    else addFill();
  };
});
const baseName = (f) => f.name.replace(/\.[^.]+$/, '');
async function pickAndAdd(skin) {
  const picked = await platform.pickImages(skin ? skinsDir : lastDir.get());
  for (const p of picked) { if (!skin) lastDir.set(p.path); await (skin ? addSkin(p.dataUrl, p.name) : addImage(p.dataUrl, p.name)); }
}
async function addImageUrl(url, name) {
  const img = await loadImg(url);
  if (img.naturalWidth === 64 && (img.naturalHeight === 64 || img.naturalHeight === 32)) await addSkin(url, name);
  else await addImage(url, name);
}

async function addFiles(files) {   // browser File objects (paste, browser drop)
  for (const f of files) {
    if (/\.json$/i.test(f.name)) { await loadDocText(await f.text(), null); continue; }
    if (!f.type.startsWith('image/')) continue;
    await addImageUrl(await readFile(f), baseName(f));
  }
}
async function addPaths(paths) {    // real paths dropped on the Tauri window
  for (const p of paths) {
    try {
      if (/\.json$/i.test(p)) { await openLayoutPath(p); continue; }
      if (!/\.(png|jpe?g|webp|gif|bmp)$/i.test(p)) { status('Skipped ' + platform.fileName(p) + ' (not an image or layout).'); continue; }
      await addImageUrl(await platform.readDataUrl(p), platform.fileName(p).replace(/\.[^.]+$/, ''));
    } catch (err) { status(String(err)); }
  }
}
platform.onFileDrop(addPaths, addFiles);
document.addEventListener('paste', (e) => {
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const files = [...e.clipboardData.items].filter((i) => i.type.startsWith('image/')).map((i) => i.getAsFile());
  if (files.length) { e.preventDefault(); addFiles(files); }
});

/* ---------------- properties panel ---------------- */

const fieldSync = [];   // functions refreshing field values from the model
function syncFields() { fieldSync.forEach((f) => f()); }

function onEdit(L, needsRebuild = false) {
  if (L.type === 'skin') ensureSkin(L);
  requestDraw();
  if (needsRebuild) { buildLayers(); }
}
function row(label, ...kids) { return el('label', { className: 'row' }, el('span', { textContent: label }), ...kids); }

function numField(L, path, label, { min = 0, max = 100, step = 1, mul = 1, slider = true } = {}) {
  const toUI = (v) => Math.round(v * mul * 100) / 100, fromUI = (v) => v / mul;
  const n = el('input', { type: 'number', step });
  const r = slider ? el('input', { type: 'range', min, max, step }) : null;
  const sync = () => { const v = toUI(getPath(L, path)); n.value = v; if (r) r.value = v; };
  const set = (v) => { if (Number.isNaN(v)) return; setPath(L, path, fromUI(v)); sync(); onEdit(L); };
  n.oninput = () => set(parseFloat(n.value)); n.onchange = commit;
  if (r) { r.oninput = () => set(parseFloat(r.value)); r.onchange = commit; }
  sync(); fieldSync.push(sync);
  return row(label, el('div', { className: 'pair' }, ...(r ? [r, n] : [n])));
}
function colorField(L, path, label) {
  const c = el('input', { type: 'color', value: getPath(L, path) });
  const set = (v) => { setPath(L, path, v); c.value = v; onEdit(L); };
  c.oninput = () => set(c.value); c.onchange = commit;
  const sw = el('div', { className: 'sw' }, c, ...SWATCHES.map((s) => { const i = el('i', { title: s }); i.style.background = s; i.onclick = (e) => { e.preventDefault(); set(s); commit(); }; return i; }));
  return row(label, sw);
}
function checkField(L, path, label, rebuild = false) {
  const c = el('input', { type: 'checkbox', checked: !!getPath(L, path) });
  c.onchange = () => { setPath(L, path, c.checked); onEdit(L); commit(); if (rebuild) buildProps(); };
  fieldSync.push(() => { c.checked = !!getPath(L, path); });
  return row(label, el('div', {}, c));
}
function selectField(L, path, label, options, rebuild = false) {
  const s = el('select', {}, ...options.map(([v, t]) => el('option', { value: v, textContent: t })));
  s.value = getPath(L, path);
  s.onchange = () => {
    setPath(L, path, s.value);
    if (path === 'font') document.fonts.load(`40px "${s.value}"`).then(requestDraw);
    onEdit(L); commit(); if (rebuild) buildProps();
  };
  return row(label, s);
}
function textField(L, path, label) {
  const t = el('input', { type: 'text', value: getPath(L, path) });
  t.oninput = () => { setPath(L, path, t.value); onEdit(L, true); };
  t.onchange = commit;
  return row(label, t);
}
const sec = (title, ...kids) => el('div', { className: 'sec' }, el('h3', { textContent: title }), ...kids);
function btns(...pairs) { return el('div', { className: 'btns' }, ...pairs.map(([t, fn, tip]) => { const b = el('button', { textContent: t, title: tip || '' }); b.onclick = fn; return b; })); }

function buildProps() {
  const P = $('#props'); P.innerHTML = ''; fieldSync.length = 0;
  const L = sel();
  if (!L) {
    P.append(el('div', { className: 'empty', innerHTML: 'Select a layer to edit it.<br><br>Start with <b>Image</b> (a shader screenshot), add a <b>Skin</b>, then <b>Text</b>.' }));
    return;
  }
  P.append(sec('Layer', textField(L, 'name', 'Name')));

  if (L.type !== 'fill') {
    P.append(sec('Position',
      numField(L, 'x', 'X', { min: 0, max: W(), slider: false }),
      numField(L, 'y', 'Y', { min: 0, max: H(), slider: false }),
      numField(L, 'scale', 'Size %', { min: 5, max: 400, mul: 100 }),
      numField(L, 'rotation', 'Rotate °', { min: -180, max: 180 }),
      numField(L, 'opacity', 'Opacity %', { min: 0, max: 100, mul: 100 }),
      checkField(L, 'flipX', 'Mirror'),
      btns(['Center', () => { L.x = W() / 2; L.y = H() / 2; commit(); syncFields(); requestDraw(); }],
        ['Center X', () => { L.x = W() / 2; commit(); syncFields(); requestDraw(); }],
        ['Center Y', () => { L.y = H() / 2; commit(); syncFields(); requestDraw(); }]),
    ));
  }

  if (L.type === 'image') {
    const fit = (cover) => {
      const img = imgFor(L.asset); if (!img) return;
      const f = cover ? Math.max : Math.min;
      L.scale = f(W() / img.naturalWidth, H() / img.naturalHeight); L.x = W() / 2; L.y = H() / 2; L.rotation = 0;
      commit(); syncFields(); requestDraw();
    };
    P.append(sec('Image',
      btns(['Cover canvas', () => fit(true), 'Fill the whole canvas (crops edges)'], ['Fit inside', () => fit(false)],
        ['Replace…', () => replaceAsset(L, lastDir.get()), 'Swap the picture, keep the settings']),
      numField(L, 'brightness', 'Brightness', { min: 0, max: 200 }),
      numField(L, 'contrast', 'Contrast', { min: 0, max: 200 }),
      numField(L, 'saturate', 'Saturation', { min: 0, max: 300 }),
      numField(L, 'blur', 'Blur px', { min: 0, max: 30, step: 0.5 }),
    ));
  }

  if (L.type === 'skin') {
    const poseSel = el('select', {}, el('option', { value: '', textContent: 'Apply a pose…' }), ...Object.keys(POSES).map((k) => el('option', { value: k, textContent: k })));
    poseSel.onchange = () => {
      if (!poseSel.value) return;
      LIMBS.forEach((k) => { L.pose[k] = 0; });
      Object.assign(L.pose, POSES[poseSel.value]);
      poseSel.value = ''; commit(); syncFields(); onEdit(L);
    };
    P.append(sec('Skin',
      btns(['Replace skin…', () => replaceAsset(L, skinsDir)]),
      selectField(L, 'model', 'Arms', [['auto-detect', 'Auto'], ['default', 'Classic (4px)'], ['slim', 'Slim (3px)']]),
      checkField(L, 'outerLayer', 'Hat/jacket layer'),
      row('Pose', poseSel),
      ...POSE_KEYS.map(([k, t, a, b]) => numField(L, 'pose.' + k, t, { min: a, max: b })),
      btns(['Reset pose', () => { Object.assign(L.pose, defaults('skin').pose); commit(); syncFields(); onEdit(L); }]),
      el('details', {}, el('summary', { textContent: 'Camera & light' }),
        numField(L, 'fov', 'Lens (FOV)', { min: 10, max: 90 }),
        numField(L, 'zoom', 'Zoom', { min: 0.3, max: 2, step: 0.05 }),
        numField(L, 'ambient', 'Ambient', { min: 0, max: 3, step: 0.05 }),
        numField(L, 'light', 'Key light', { min: 0, max: 3, step: 0.05 })),
    ));
  }

  if (L.type === 'text') {
    const ta = el('textarea', { rows: 2, value: L.text });
    ta.oninput = () => { L.text = ta.value; onEdit(L); }; ta.onchange = commit;
    P.append(sec('Text',
      ta,
      selectField(L, 'font', 'Font', FONTS.map((f) => [f, f])),
      checkField(L, 'uppercase', 'UPPERCASE'),
      numField(L, 'size', 'Size', { min: 10, max: 400 }),
      colorField(L, 'color', 'Color'),
      numField(L, 'strokeWidth', 'Outline', { min: 0, max: 40 }),
      colorField(L, 'strokeColor', 'Outline color'),
      selectField(L, 'align', 'Align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]),
      numField(L, 'lineHeight', 'Line height', { min: 0.6, max: 2, step: 0.05 }),
      numField(L, 'letterSpacing', 'Spacing', { min: -10, max: 40 }),
      checkField(L, 'extrude.on', '3D extrude', true),
      ...(L.extrude.on ? [numField(L, 'extrude.depth', 'Depth', { min: 1, max: 40 }), colorField(L, 'extrude.color', 'Extrude color')] : []),
      checkField(L, 'box.on', 'Box behind', true),
      ...(L.box.on ? [colorField(L, 'box.color', 'Box color'), numField(L, 'box.opacity', 'Box opacity', { min: 0, max: 100, mul: 100 }), numField(L, 'box.pad', 'Box padding', { min: 0, max: 80 })] : []),
    ));
  }

  if (L.type === 'fill') {
    P.append(sec('Fill',
      selectField(L, 'mode', 'Type', [['solid', 'Solid color'], ['fade', 'Edge fade'], ['vignette', 'Vignette']], true),
      colorField(L, 'color', 'Color'),
      ...(L.mode === 'fade' ? [selectField(L, 'side', 'From', [['bottom', 'Bottom'], ['top', 'Top'], ['left', 'Left'], ['right', 'Right']])] : []),
      ...(L.mode !== 'solid' ? [numField(L, 'size', 'Size %', { min: 5, max: 100 })] : []),
      numField(L, 'opacity', 'Opacity %', { min: 0, max: 100, mul: 100 }),
    ));
  }

  if (L.type !== 'fill') {
    const fx = [
      checkField(L, 'shadow.on', 'Drop shadow', true),
      ...(L.shadow.on ? [colorField(L, 'shadow.color', 'Color'), numField(L, 'shadow.opacity', 'Opacity %', { min: 0, max: 100, mul: 100 }),
        numField(L, 'shadow.blur', 'Blur', { min: 0, max: 100 }), numField(L, 'shadow.dx', 'Offset X', { min: -60, max: 60 }), numField(L, 'shadow.dy', 'Offset Y', { min: -60, max: 60 })] : []),
      checkField(L, 'glow.on', 'Glow', true),
      ...(L.glow.on ? [colorField(L, 'glow.color', 'Color'), numField(L, 'glow.size', 'Size', { min: 1, max: 150 })] : []),
    ];
    if (L.type !== 'text') {
      fx.push(checkField(L, 'outline.on', 'Outline', true));
      if (L.outline.on) fx.push(colorField(L, 'outline.color', 'Color'), numField(L, 'outline.width', 'Width', { min: 1, max: 40 }));
    }
    P.append(sec('Effects', ...fx));
  }
}

async function replaceAsset(L, dir) {
  const [p] = await platform.pickImages(dir, false);
  if (!p) return;
  L.asset = addAsset(p.dataUrl);
  commit(); onEdit(L); buildProps();
}

/* ---------------- header ---------------- */

const fmtSel = $('#format');
for (const [k, f] of Object.entries(FORMATS)) fmtSel.append(el('option', { value: k, textContent: f.label }));
fmtSel.onchange = () => {
  const ow = W(), oh = H();
  doc.format = fmtSel.value;
  for (const L of doc.layers) { L.x = Math.round(L.x * W() / ow); L.y = Math.round(L.y * H() / oh); }
  commit(); buildAll();
  status('Canvas changed. Use "Cover canvas" on the background image if it no longer fills the frame.');
};
$('#docName').oninput = () => { doc.name = $('#docName').value.trim() || 'untitled'; setDirty(true); };
$('#docName').onchange = commit;
$('#safe').onchange = requestDraw;
$('#small').onchange = () => { fitView(); requestDraw(); };

function buildAll() {
  fmtSel.value = doc.format; $('#docName').value = doc.name;
  fitView(); buildLayers(); buildProps(); requestDraw();
}

/* ---------------- files ---------------- */

function serialize() {
  const used = new Set(doc.layers.map((l) => l.asset).filter(Boolean));
  const assets = Object.fromEntries(Object.entries(doc.assets).filter(([k]) => used.has(k)));
  return JSON.stringify({ app: 'zeru-thumbnail-editor', version: 1, name: doc.name, format: doc.format, layers: doc.layers, assets }, null, 1);
}
const PNG = { name: 'PNG image', extensions: ['png'] }, JPG = { name: 'JPG image', extensions: ['jpg'] }, PSD = { name: 'Photoshop document', extensions: ['psd'] };
const LAYOUT = { name: 'Thumbnail layout', extensions: ['json'] };
// Exports go next to the layout file by default (a video's thumb\ folder), named after the layout.
const exportSuggest = (ext) => platform.joinPath(filePath ? platform.dirOf(filePath) : lastDir.get(), `${doc.name}.${ext}`);

async function saveLayout(saveAs = false) {
  commit();
  // A Claude spec (.spec.json) is saved as a new .thumb.json next to it, never over the spec.
  const isSpec = filePath && /\.spec\.json$/i.test(filePath);
  const target = saveAs || !filePath || isSpec ? null : filePath;
  const suggested = isSpec ? filePath.replace(/\.spec\.json$/i, '.thumb.json') : platform.joinPath(lastDir.get(), `${doc.name}.thumb.json`);
  try {
    const p = await platform.saveFile({ data: serialize(), path: target, suggested, filter: LAYOUT });
    if (!p) return;
    if (p !== 'download') { filePath = p; lastDir.set(p); }
    setDirty(false); status('Saved ' + (p === 'download' ? 'layout' : p));
  } catch (err) { status('Save failed: ' + err); }
}
async function openLayout() {
  if (dirty && !(await platform.confirmDialog('Discard unsaved changes?'))) return;
  try {
    const r = await platform.openLayoutDialog(lastDir.get());
    if (r) applyLayoutText(r.text, r.path);
  } catch (err) { status('Open failed: ' + err); }
}
async function openLayoutPath(path) {
  if (dirty && !(await platform.confirmDialog('Discard unsaved changes?'))) return;
  try { applyLayoutText(await platform.loadLayoutPath(path), path); }
  catch (err) { status('Open failed: ' + err); }
}
async function loadDocText(text, path) {
  if (dirty && !(await platform.confirmDialog('Discard unsaved changes?'))) return;
  applyLayoutText(text, path);
}
function applyLayoutText(text, path) {
  let o;
  try { o = JSON.parse(text); } catch { status('That file is not valid JSON.'); return; }
  if (!Array.isArray(o.layers)) { status('Not a thumbnail layout (no "layers").'); return; }
  filePath = path || null;
  if (path) lastDir.set(path);
  if (!o.name && path) o.name = platform.fileName(path).replace(/(\.spec|\.thumb)?\.json$/i, '');
  loadDoc(o);
  status('Opened ' + (path || doc.name) + (path && /\.spec\.json$/i.test(path) ? '. Save writes a .thumb.json next to it.' : '.'));
}
function loadDoc(o) {
  doc = newDoc(FORMATS[o.format] ? o.format : 'youtube');
  doc.name = o.name || 'untitled';
  doc.assets = o.assets || {};
  doc.layers = o.layers.map((L) => normalize(L));
  skinCache.clear(); outlineCache.clear();
  selId = null; hist = []; fut = []; commit(); setDirty(false);
  buildAll();
}
async function renderAll() {
  await settleSkins();
  for (const L of doc.layers) if (L.type === 'image') await loadImg(doc.assets[L.asset]).catch(() => {});
}
async function afterExport(p, what) {
  if (!p) { status('Export cancelled.'); return false; }
  if (p !== 'download') lastDir.set(p);
  status(what + (p === 'download' ? '' : ' → ' + p));
  if (p !== 'download') showRevealButton(p);
  return true;
}
async function exportImage(type) {
  status('Rendering…');
  try {
    await renderAll();
    const c = canvas(W(), H());
    const ctx = c.getContext('2d');
    if (type === 'jpg') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W(), H()); }
    renderLayers(ctx);
    const mime = type === 'jpg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise((r) => c.toBlob(r, mime, 0.92));
    const p = await platform.saveFile({ data: blob, suggested: exportSuggest(type), filter: type === 'jpg' ? JPG : PNG });
    const mb = blob.size / 1048576;
    await afterExport(p, `Exported ${type.toUpperCase()} (${mb.toFixed(2)} MB)` + (doc.format === 'youtube' && mb > 2 ? '. Over YouTube\'s 2 MB limit: export as JPG instead' : ''));
  } catch (err) { status('Export failed: ' + err); }
}
async function exportPSD() {
  status('Building PSD…');
  try {
    await renderAll();
    const children = doc.layers.map((L) => { const c = canvas(W(), H()); drawLayer(c.getContext('2d'), L); return { name: L.name, canvas: c, hidden: !L.visible }; });
    const comp = canvas(W(), H()); renderLayers(comp.getContext('2d'));
    const buf = writePsd({ width: W(), height: H(), children, canvas: comp });
    const p = await platform.saveFile({ data: buf, suggested: exportSuggest('psd'), filter: PSD });
    await afterExport(p, `Exported PSD with ${children.length} layers (opens in Krita and CLIP STUDIO PAINT)`);
  } catch (err) { status('Export failed: ' + err); }
}
function showRevealButton(p) {
  const b = el('button', { className: 'inline' }, icon('folder'), 'Show in folder');
  b.onclick = () => platform.revealInFolder(p);
  $('#status').append(' ', b);
}

$('#btnNew').onclick = async () => {
  if (dirty && !(await platform.confirmDialog('Discard unsaved changes?'))) return;
  filePath = null; loadDoc(starterDoc(doc.format)); status('New layout.');
};
$('#btnOpen').onclick = openLayout;
$('#btnSave').onclick = (e) => saveLayout(e.shiftKey);
$('#btnPng').onclick = () => exportImage('png');
$('#btnJpg').onclick = () => exportImage('jpg');
$('#btnPsd').onclick = exportPSD;

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 's') { e.preventDefault(); saveLayout(e.shiftKey); return; }
  if (mod && k === 'o') { e.preventDefault(); openLayout(); return; }
  if (mod && k === 'e') { e.preventDefault(); exportImage('png'); return; }
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
  if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
  if (mod && k === 'd') { e.preventDefault(); duplicate(); return; }
  if (k === 'delete' || k === 'backspace') { e.preventDefault(); removeLayer(); return; }
  const L = sel();
  if (L && L.type !== 'fill' && k.startsWith('arrow')) {
    e.preventDefault();
    const d = e.shiftKey ? 10 : 1;
    if (k === 'arrowleft') L.x -= d; if (k === 'arrowright') L.x += d;
    if (k === 'arrowup') L.y -= d; if (k === 'arrowdown') L.y += d;
    syncFields(); requestDraw(); commitSoon();
  }
});

/* ---------------- skin library ---------------- */

let skinsDir = localStorage.getItem('skinsDir') || '';
async function faceOf(url) {
  const img = await loadImg(url);
  const c = canvas(32, 32), g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 8, 8, 8, 8, 0, 0, 32, 32);     // face
  g.drawImage(img, 40, 8, 8, 8, 0, 0, 32, 32);    // hat layer
  return c;
}
async function loadSkinLibrary() {
  if (!platform.isTauri) { $('#skinSec').hidden = true; return; }
  if (!skinsDir) skinsDir = await platform.defaultSkinsDir();
  $('#skinDir').textContent = platform.fileName(skinsDir); $('#skinDir').title = skinsDir;
  const box = $('#skinLib'); box.innerHTML = '';
  let list;
  try { list = await platform.listSkins(skinsDir); }
  catch { box.append(el('div', { className: 'muted', textContent: 'Folder not found. Pick one with "Folder…".' })); return; }
  if (!list.length) box.append(el('div', { className: 'muted', textContent: 'No PNG skins in this folder.' }));
  for (const s of list) {
    const b = el('button', { className: 'skinItem', title: `Add ${s.name}
${s.path}` }, await faceOf(s.data_url), el('span', { textContent: s.name }));
    b.onclick = () => addSkin(s.data_url, s.name);
    box.append(b);
  }
}
$('#skinRefresh').onclick = loadSkinLibrary;
$('#skinFolder').onclick = async () => {
  const d = await platform.pickFolder(skinsDir);
  if (!d) return;
  skinsDir = d; localStorage.setItem('skinsDir', d); loadSkinLibrary();
};

/* ---------------- start ---------------- */

function starterDoc(format = 'youtube') {
  const o = newDoc(format);
  const prev = doc; doc = o;
  const bg = defaults('fill'); bg.name = 'Background color';
  const fade = defaults('fill'); fade.name = 'Fade'; fade.mode = 'vignette'; fade.color = '#060C11'; fade.opacity = 0.7;
  const t = defaults('text'); t.text = 'ZERU TAISHO';
  if (format === 'youtube') { t.x = 420; t.y = 180; } else { t.y = 380; }
  o.layers = [bg, fade, t];
  doc = prev;
  return o;
}

async function selfTest() {
  // ?selftest: builds a layout with a generated skin and logs the result (used to check the editor works).
  const sk = canvas(64, 64), g = sk.getContext('2d');
  g.fillStyle = '#84C3EC'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#FFFEF4'; g.fillRect(8, 8, 8, 8); g.fillRect(0, 8, 32, 8);
  g.fillStyle = '#132637'; g.fillRect(20, 20, 20, 12); g.fillRect(44, 20, 12, 12); g.fillRect(4, 20, 8, 12);
  loadDoc(starterDoc('youtube'));
  await addSkin(sk.toDataURL(), 'Test skin');
  const L = sel(); Object.assign(L.pose, POSES.wave); ensureSkin(L);
  await settleSkins();
  const e = skinCache.get(L.id);
  drawView();
  console.log('SELFTEST skin trim=' + JSON.stringify(e && e.trim) + ' layers=' + doc.layers.length + ' fonts=' + document.fonts.check('40px "Superstar"') + '/' + document.fonts.check('40px "Monocraft"'));
  const buf = writePsd({ width: 64, height: 64, children: [{ name: 'a', canvas: canvas(64, 64) }] });
  console.log('SELFTEST psd bytes=' + buf.byteLength);
  loadDoc({ format: 'vertical', name: 'partial', assets: { s: sk.toDataURL() }, layers: [{ type: 'fill', mode: 'fade' }, { type: 'skin', asset: 's', pose: { rArmFwd: 90 } }, { type: 'text', text: 'A', shadow: { on: false } }] });
  await settleSkins(); drawView();
  const [f, s2, t] = doc.layers;
  console.log('SELFTEST partial format=' + doc.format + ' fadeSide=' + f.side + ' skinPose=' + JSON.stringify(s2.pose) + ' textFont=' + t.font + ' shadowBlur=' + t.shadow.blur + ' rendered=' + !!(skinCache.get(s2.id) || {}).canvas);
  console.log('SELFTEST OK');
}

(async () => {
  hydrateIcons();
  await Promise.all(['Superstar', 'Monocraft'].map((f) => document.fonts.load(`40px "${f}"`).catch(() => {})));
  if (!document.fonts.check('40px "Superstar"')) status('Superstar font not found. Text will use a fallback font.');
  if (location.search.includes('selftest')) { selfTest().catch((err) => console.log('SELFTEST FAIL ' + err.stack)); return; }
  loadDoc(starterDoc('youtube'));
  loadSkinLibrary().catch((err) => status('Skin library: ' + err));
  const f = await platform.initialFile();
  if (f) await openLayoutPath(f);
})();
