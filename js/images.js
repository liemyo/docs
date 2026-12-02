// Images: insert, select with resize handles, wrap modes, alt text.
import { E } from './state.js';
import { h, icon, toast, ask, readFile, dialog, field, esc } from './ui.js';
import { signaturePanel, defaultSize } from './signature.js';
import { pageAtY, pageBox, imgStyle } from './paginate.js';

const MAX_SIDE = 2400;

export async function shrink(dataUrl, type = '') {
  if (/svg|gif/.test(type) || dataUrl.startsWith('data:image/svg') || dataUrl.startsWith('data:image/gif')) return dataUrl;
  const img = await loadImg(dataUrl);
  const big = Math.max(img.naturalWidth, img.naturalHeight);
  if (big <= MAX_SIDE && dataUrl.length < 2.5e6) return dataUrl;
  const k = Math.min(1, MAX_SIDE / big);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0, c.width, c.height);
  const png = /png|webp/.test(type) || dataUrl.startsWith('data:image/png');
  const out = c.toDataURL(png ? 'image/png' : 'image/jpeg', .9);
  return png && out.length > 3e6 ? c.toDataURL('image/jpeg', .9) : out;
}
export function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
// Content width of the page the caret (or the given image) is on — pages of a landscape section are wider.
function contentWidth(el) {
  const g = E.geo;
  let pg = 0;
  try { pg = el ? pageAtY(boxOf(el).top) : (E.caretPage?.() ?? 0); } catch { }
  return pageBox(pg).w - g.ML - g.MR;
}

// Caret position in page space: {pg, x, y} (x/y from the page's top-left corner).
function caretSpot() {
  const r = E.range();
  if (!r) return null;
  let rect = r.getClientRects()[0];
  if (!rect || (!rect.width && !rect.height)) { const n = r.startContainer; rect = (n.nodeType === 1 ? (n.childNodes[r.startOffset] || n) : n.parentElement).getBoundingClientRect?.(); }
  if (!rect) return null;
  const pr = E.pages.getBoundingClientRect(), z = E.zoom;
  const X = (rect.left - pr.left) / z, Y = (rect.top - pr.top) / z;
  const pg = pageAtY(Y), b = pageBox(pg);
  return { pg, x: X - (b.x || 0), y: Y - b.top };
}

// Images are placed BEHIND the text by default (like a picture "Di belakang teks" in Word / Google Docs),
// at the caret's spot on the page. Pass mode:'inline' for an image that flows with the text.
export async function insertImage(dataUrl, { alt = '', remote = false, mode = 'behind' } = {}) {
  if (!E.canEdit()) return;
  let w = 0, ratio = 0;
  try { const i = await loadImg(dataUrl); w = Math.min(i.naturalWidth, contentWidth()); ratio = i.naturalHeight / i.naturalWidth; } catch { if (!remote) { toast('Gambar tidak dapat dibaca'); return; } }
  let src = dataUrl, extra = '';
  if (!remote) { const id = E.addAsset(dataUrl); src = E.assetURL(id); extra = ` data-asset="${id}"`; }
  if (mode !== 'inline' && w && ratio && !E.doc.page.pageless) {
    E.restoreSel();
    const sp = caretSpot();
    if (sp) {
      const g = E.geo, b = pageBox(sp.pg);
      let hh = w * ratio;
      const maxH = b.h - g.MT - g.MB;
      if (hh > maxH) { w = w * maxH / hh; hh = maxH; }
      const x = Math.max(0, Math.min(b.w - w, w >= contentWidth() - 4 ? g.ML : sp.x));
      const y = Math.max(0, Math.min(b.h - hh, sp.y));
      const z = topZ(mode) + 1;
      E.insertHTML(`<img src="${esc(src)}"${extra} alt="${esc(alt)}" data-wrap="${mode}" data-pg="${sp.pg}" data-x="${r1(x)}" data-y="${r1(y)}" data-z="${z}" style="width:${r1(w)}px;height:${r1(hh)}px">`);
      const img = [...E.body.querySelectorAll(`img[data-wrap="${mode}"]`)].find(i => +i.dataset.z === z && i.getAttribute('src') === src);
      if (img) { fixParent(img); requestAnimationFrame(() => select(img)); }
      return;
    }
  }
  E.insertHTML(`<img src="${esc(src)}"${extra} alt="${esc(alt)}"${w ? ` style="width:${Math.round(w)}px"` : ''}>`);
}
const r1 = v => Math.round(v * 10) / 10;
export async function insertFiles(files) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    if (f.size > 25e6) { toast(`${f.name} terlalu besar (maks. 25 MB)`); continue; }
    const d = await readFile(f);
    await insertImage(await shrink(d, f.type), { alt: f.name.replace(/\.[^.]+$/, '') });
  }
}
export async function insertByUrl() {
  const url = await ask({ title: 'Sisipkan gambar dengan URL', label: 'Tempel URL gambar. Pastikan Anda memiliki izin untuk menggunakan gambar tersebut.', placeholder: 'https://…', ok: 'Sisipkan' });
  if (!url?.trim()) return;
  const u = url.trim();
  try {
    const r = await fetch(u, { mode: 'cors' });
    if (!r.ok) throw 0;
    const b = await r.blob();
    if (!b.type.startsWith('image/')) throw 0;
    const d = await readFile(b);
    await insertImage(await shrink(d, b.type));
  } catch {
    await insertImage(u, { remote: true });
  }
}
export async function insertFromCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { toast('Kamera tidak tersedia di perangkat ini'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280 } }); } catch { toast('Izin kamera ditolak'); return; }
  const v = h('video', { autoplay: true, playsinline: true, muted: true, style: { width: '100%', borderRadius: '12px', background: '#000' } });
  v.srcObject = stream;
  const shot = await dialog({
    title: 'Ambil foto', width: 560, body: v,
    buttons: [{ label: 'Batal', value: null }, { label: 'Ambil foto', primary: true, action: () => { const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); return c.toDataURL('image/jpeg', .9); } }],
  });
  stream.getTracks().forEach(t => t.stop());
  if (shot) insertImage(shot, { alt: 'Foto' });
}

/* ---------- Tanda tangan ---------- */
// Dialog bersama dengan Amatu Sheets (signature.js): tersimpan / gambar / ketik / unggah foto (latar dihapus otomatis).
export function signatureDialog(title = 'Sisipkan tanda tangan', ok = 'Sisipkan') {
  let closeFn = null, btn = null;
  const panel = signaturePanel({ toast, onReady: v => { if (btn) btn.disabled = !v; }, onPick: sig => closeFn?.(sig) });
  return dialog({
    title, width: 'min(640px, calc(100vw - 32px))', body: panel.el,
    buttons: [{ label: 'Batal', value: null }, { label: ok, primary: true, action: async () => { const sig = await panel.result(); if (!sig) { toast('Buat tanda tangan dulu'); return false; } return sig; } }],
    onOpen: (box, close) => {
      closeFn = close;
      btn = box.querySelector('[data-primary]');
      if (btn) btn.disabled = true;
      setTimeout(() => { if (!box.contains(document.activeElement)) panel.focus(); }, 60);
    },
  }).finally(() => panel.destroy());
}
// PNG transparan sebaris di posisi kursor, ±3 baris tingginya; bisa diubah ukurannya / dibungkus teks seperti gambar lain.
export async function insertSignature() {
  if (!E.canEdit()) return;
  const sig = await signatureDialog();
  if (!sig || sig === true) { E.restoreSel(); return; }
  const id = E.addAsset(sig.url), { w } = defaultSize(sig, 64, 240);
  E.insertHTML(`<img src="${esc(E.assetURL(id))}" data-asset="${id}" data-sig="1" alt="Tanda tangan" style="width:${Math.min(w, contentWidth())}px">`);
}
export async function replaceSignature(img) {
  if (!E.canEdit() || !img?.isConnected) return;
  const hh = img.getBoundingClientRect().height / E.zoom;
  const sig = await signatureDialog('Ganti tanda tangan', 'Ganti');
  if (!sig || sig === true || !img.isConnected) return;
  E.hist.before();
  const id = E.addAsset(sig.url);
  img.dataset.asset = id; img.dataset.sig = '1'; img.src = E.assetURL(id);
  if (hh > 4) { img.style.width = Math.round(Math.min(isFloat(img) ? 2000 : contentWidth(img), hh * sig.w / sig.h)) + 'px'; if (img.style.height) img.style.height = Math.round(hh) + 'px'; }
  E.changed();
  if (selected() === img) position();
}

/* ---------- Layout modes ---------- */
// inline | wrap-l | wrap-r | break (flow with the text) · behind | front (free position on the page)
export const MODES = [
  ['inline', 'Sejajar dengan teks', 'format_image_left'],
  ['wrap-l', 'Bungkus teks (gambar di kiri)', 'wrap_text'],
  ['wrap-r', 'Bungkus teks (gambar di kanan)', 'format_image_right'],
  ['break', 'Pisahkan teks (atas & bawah)', 'align_horizontal_center'],
  ['behind', 'Di belakang teks', 'flip_to_back'],
  ['front', 'Di depan teks', 'flip_to_front'],
];
export const isFloat = img => img?.dataset?.wrap === 'behind' || img?.dataset?.wrap === 'front';
export function modeOf(img) {
  if (isFloat(img)) return img.dataset.wrap;
  for (const k of ['wrap-l', 'wrap-r', 'break']) if (img.classList.contains(k)) return k;
  return 'inline';
}
// Box of the image without rotation, in page-stack coordinates (unscaled).
function boxOf(img) {
  let x = 0, y = 0, el = img;
  while (el && el !== E.pages) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
  return { left: x, top: y, w: img.offsetWidth, h: img.offsetHeight };
}
const floats = () => [...E.body.querySelectorAll('img[data-wrap="behind"], img[data-wrap="front"]')];
function topZ(layer) { let m = 0; for (const i of E.body.querySelectorAll(`img[data-wrap="${layer}"]`)) m = Math.max(m, +i.dataset.z || 0); return m; }
function renumber(layer) {
  floats().filter(i => i.dataset.wrap === layer).sort((a, b) => (+a.dataset.z || 0) - (+b.dataset.z || 0)).forEach((i, k) => { i.dataset.z = k + 1; });
}
// A floating image must be positioned against the document body: lift it out of checklists, columns or tables.
function fixParent(img) {
  if (img.offsetParent === E.body || !img.isConnected) return;
  let top = img;
  while (top.parentNode && top.parentNode !== E.body) top = top.parentNode;
  let host = /^(P|H[1-6])$/.test(top.tagName) && top !== img ? top : null;
  if (!host) { let s = top.previousElementSibling; while (s && !/^(P|H[1-6])$/.test(s.tagName)) s = s.previousElementSibling; host = s; }
  if (!host) { let s = top.nextElementSibling; while (s && !/^(P|H[1-6])$/.test(s.tagName)) s = s.nextElementSibling; host = s; }
  if (!host) { host = document.createElement('p'); host.innerHTML = '<br>'; top.before(host); }
  host.prepend(img);
}

export function setMode(mode, img = selected()) {
  if (!img || !E.canEdit()) return;
  const was = modeOf(img);
  if (was === mode) return;
  E.hist.before();
  if (mode === 'behind' || mode === 'front') {
    if (!isFloat(img)) {
      const b = boxOf(img), pg = pageAtY(b.top + b.h / 2), pb = pageBox(pg);
      img.classList.remove('wrap-l', 'wrap-r', 'break');
      if (!img.className) img.removeAttribute('class');
      Object.assign(img.dataset, { pg, x: r1(Math.max(0, Math.min(pb.w - b.w, b.left - (pb.x || 0)))), y: r1(Math.max(0, Math.min(pb.h - b.h, b.top - pb.top))) });
      img.style.width = r1(b.w) + 'px'; img.style.height = r1(b.h) + 'px';
    }
    img.dataset.wrap = mode;
    img.dataset.z = topZ(mode) + 1;
    fixParent(img);
  } else {
    if (isFloat(img)) {
      for (const k of ['wrap', 'pg', 'x', 'y', 'z']) delete img.dataset[k];
      img.style.left = img.style.top = img.style.zIndex = '';
      const cw = contentWidth(img), w = img.offsetWidth;
      if (w > cw) { const k = cw / w; img.style.width = r1(cw) + 'px'; if (img.style.height) img.style.height = r1(img.offsetHeight * k) + 'px'; }
    }
    img.classList.remove('wrap-l', 'wrap-r', 'break');
    if (mode !== 'inline') img.classList.add(mode);
    if (!img.className) img.removeAttribute('class');
  }
  imgStyle(img);
  E.changed();
  requestAnimationFrame(() => { if (selected() === img) { rebuild(); } });
}
// Z order. "Paling bawah" = behind the text, under every other image.
export function arrange(kind, img = selected()) {
  if (!img || !E.canEdit()) return;
  E.hist.before();
  if (kind === 'top') { if (img.dataset.wrap !== 'front') setLayer(img, 'front'); img.dataset.z = topZ('front') + 1; }
  else if (kind === 'bottom') { if (img.dataset.wrap !== 'behind') setLayer(img, 'behind'); img.dataset.z = Math.min(0, ...floats().filter(i => i.dataset.wrap === 'behind' && i !== img).map(i => +i.dataset.z || 0)) - 1; }
  else {
    if (!isFloat(img)) setLayer(img, kind === 'up' ? 'front' : 'behind');
    const same = floats().filter(i => i.dataset.wrap === img.dataset.wrap).sort((a, b) => (+a.dataset.z || 0) - (+b.dataset.z || 0));
    const k = same.indexOf(img), j = kind === 'up' ? k + 1 : k - 1;
    if (j >= 0 && j < same.length) { const t = same[j].dataset.z; same[j].dataset.z = img.dataset.z; img.dataset.z = t; }
    else if (kind === 'up' && img.dataset.wrap === 'behind') { img.dataset.wrap = 'front'; img.dataset.z = 0; }
    else if (kind === 'down' && img.dataset.wrap === 'front') { img.dataset.wrap = 'behind'; img.dataset.z = topZ('behind') + 1; }
  }
  renumber('behind'); renumber('front');
  floats().forEach(imgStyle);
  E.changed();
  requestAnimationFrame(rebuild);
}
function setLayer(img, layer) {
  if (!isFloat(img)) {
    const b = boxOf(img), pg = pageAtY(b.top + b.h / 2), pb = pageBox(pg);
    img.classList.remove('wrap-l', 'wrap-r', 'break');
    if (!img.className) img.removeAttribute('class');
    Object.assign(img.dataset, { pg, x: r1(Math.max(0, Math.min(pb.w - b.w, b.left - (pb.x || 0)))), y: r1(Math.max(0, Math.min(pb.h - b.h, b.top - pb.top))) });
    img.style.width = r1(b.w) + 'px'; img.style.height = r1(b.h) + 'px';
    fixParent(img);
  }
  img.dataset.wrap = layer;
}

/* ---------- Page placement helpers ---------- */
export function placeOnPage(kind, img = selected()) {
  if (!img || !E.canEdit()) return;
  E.hist.before();
  if (!isFloat(img)) { setLayer(img, 'behind'); img.dataset.z = topZ('behind') + 1; }
  const g = E.geo, pg = +img.dataset.pg || 0, b = pageBox(pg);
  const nat = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : img.offsetHeight / img.offsetWidth;
  let w = img.offsetWidth, hh = img.offsetHeight, x = +img.dataset.x || 0, y = +img.dataset.y || 0;
  if (kind === 'fill') { w = b.w; hh = b.h; x = 0; y = 0; }
  else if (kind === 'fit') { const k = Math.min(b.w / w, b.h / hh); w *= k; hh *= k; x = (b.w - w) / 2; y = (b.h - hh) / 2; }
  else if (kind === 'margins') { w = b.w - g.ML - g.MR; hh = b.h - g.MT - g.MB; x = g.ML; y = g.MT; }
  else if (kind === 'fitm') { const W = b.w - g.ML - g.MR, Hh = b.h - g.MT - g.MB, k = Math.min(W / w, Hh / hh); w *= k; hh *= k; x = g.ML + (W - w) / 2; y = g.MT + (Hh - hh) / 2; }
  else if (kind === 'cx') x = (b.w - w) / 2;
  else if (kind === 'cy') y = (b.h - hh) / 2;
  else if (kind === 'natural') { w = Math.min(img.naturalWidth || w, b.w); hh = w * nat; }
  Object.assign(img.dataset, { x: r1(x), y: r1(y) });
  img.style.width = r1(w) + 'px'; img.style.height = r1(hh) + 'px';
  imgStyle(img);
  E.changed();
  requestAnimationFrame(rebuild);
}

/* ---------- Rotation / flip ---------- */
export function rotateBy(deg, img = selected()) {
  if (!img || !E.canEdit()) return;
  E.hist.before();
  setRot(img, (+img.dataset.rot || 0) + deg);
  E.changed(); requestAnimationFrame(rebuild);
}
function setRot(img, deg) {
  let d = ((Math.round(deg * 10) / 10) % 360 + 540) % 360 - 180;
  if (d === -180) d = 180;
  if (d) img.dataset.rot = d; else delete img.dataset.rot;
  imgStyle(img);
}
export function flip(axis, img = selected()) {
  if (!img || !E.canEdit()) return;
  E.hist.before();
  const f = img.dataset.flip || '';
  let hz = f.includes('h'), vt = f.includes('v');
  if (axis === 'h') hz = !hz; else vt = !vt;
  const v = (hz ? 'h' : '') + (vt ? 'v' : '');
  if (v) img.dataset.flip = v; else delete img.dataset.flip;
  imgStyle(img);
  E.changed(); requestAnimationFrame(rebuild);
}
export function resetRotation(img = selected()) {
  if (!img || !E.canEdit()) return;
  E.hist.before(); delete img.dataset.rot; delete img.dataset.flip; imgStyle(img); E.changed(); requestAnimationFrame(rebuild);
}
// Scale around the centre (zoom); k relative to the current size.
export function scaleBy(k, img = selected(), { record = true } = {}) {
  if (!img || !E.canEdit()) return;
  if (record) E.hist.before();
  const w0 = img.offsetWidth, h0 = img.offsetHeight;
  let w = w0 * k, hh = h0 * k;
  const fl = isFloat(img), b = fl ? pageBox(+img.dataset.pg || 0) : null;
  const maxW = fl ? b.w * 3 : contentWidth(img) * 1.5;
  if (w > maxW) { hh *= maxW / w; w = maxW; }
  if (w < 12) { hh *= 12 / w; w = 12; }
  img.style.width = r1(w) + 'px';
  if (img.style.height || fl) img.style.height = r1(hh) + 'px';
  if (fl) { img.dataset.x = r1((+img.dataset.x || 0) - (w - w0) / 2); img.dataset.y = r1((+img.dataset.y || 0) - (hh - h0) / 2); imgStyle(img); }
  if (record) E.changed();
  position();
}

/* ---------- Selection, move, resize, rotate ---------- */
let frame = null, bar = null, barOn = false, rotPop = null, lastTap = null;
export const selected = () => E.selImg?.isConnected ? E.selImg : null;

export function select(img) {
  if (E.selImg === img && frame) return position();
  deselect();
  E.selImg = img;
  img.classList.add('sel');
  // keyboard focus on the page so Ctrl/⌘+C / X / V reach the editor (dragging prevents the default focus)
  const ae = document.activeElement;
  if (E.body.isContentEditable && ae !== E.body && !E.body.contains(ae)) E.body.focus({ preventScroll: true });
  else if (ae?.matches?.('input, textarea, select')) ae.blur();
  const r = document.createRange();
  r.selectNode(img);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  if (E.mode === 'view') return;
  build();
  addEventListener('keydown', onKey, true);
  tapHint();
}
// One tap selects the picture (frame: move, resize, rotate); a double tap opens its edit menu.
function tapHint() {
  let n = 0;
  try { n = +localStorage.getItem('adocs.imgTapHint') || 0; if (n < 3) localStorage.setItem('adocs.imgTapHint', n + 1); } catch { }
  if (n < 3 && !barOn) toast('Ketuk 2x gambar untuk membuka menu edit gambar', { ms: 2600 });
}
export function showMenu(img = selected()) {
  if (!img || E.mode === 'view' || !E.body.contains(img)) return;
  if (selected() !== img) select(img);
  barOn = true;
  if (!frame) build(); else if (!bar) buildBar();
  position();
}
// pointerdown (capture) on the pages: two taps on the same picture within 450 ms = open the menu.
export function noteTap(e) {
  if (e.button > 0 || E.hfEditing || E.mode === 'view') return;
  const t = e.target;
  if (t.closest?.('.img-frame i')) return;          // resize / rotate handles
  let img = null;
  if (t.tagName === 'IMG' && E.body.contains(t)) img = t;
  else if (t.closest?.('.img-frame')) img = selected();
  else if (E.body.contains(t) || t === E.body) img = hitFloat(e);
  if (!img) { lastTap = null; return; }
  const now = performance.now(), l = lastTap;
  if (l && l.img === img && now - l.t < 450 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 30) {
    lastTap = null;
    setTimeout(() => showMenu(img), 0);
  } else lastTap = { img, t: now, x: e.clientX, y: e.clientY };
}
function build() {
  const img = selected(); if (!img) return;
  const fl = isFloat(img);
  frame = h('div', { class: 'img-frame' + (fl ? ' fl' : '') }, fl ? h('div', { class: 'mv' }) : null, h('b', { class: 'stem' }),
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rot'].map(k => h('i', { dataset: { h: k } })), h('div', { class: 'dim' }));
  frame.addEventListener('mousedown', onFrameDown);
  frame.addEventListener('touchstart', onFrameDown, { passive: false });
  frame.addEventListener('contextmenu', e => { e.preventDefault(); E.imgContext?.(e, img); });
  E.pages.append(frame);
  if (barOn) buildBar(); else position();
}
function buildBar() {
  const img = selected(); if (!img) return;
  const m = modeOf(img), fl = isFloat(img), f = img.dataset.flip || '';
  bar = h('div', { class: 'float-bar glass-strong' },
    ...MODES.map(([k, tip, ic]) => btn(ic, tip, () => setMode(k), m === k)),
    h('div', { class: 'tb-sep' }),
    btn('crop', 'Pangkas (crop)', () => E.imgTool?.('crop', img)),
    btn('rotate_90_degrees_cw', 'Rotasi presisi (per 1°) & cermin', e => toggleRotPop(e.currentTarget), !!rotPop),
    btn('flip', 'Cermin horizontal (mirror)', () => flip('h'), f.includes('h')),
    btn('photo_size_select_large', 'Ukuran, posisi & rotasi', () => E.imgTool?.('format', img)),
    btn('auto_fix_high', 'Tingkatkan gambar / scan / fotokopi', () => E.imgTool?.('enhance', img)),
    btn('ink_eraser', 'Hapus latar belakang', () => E.imgTool?.('bg', img)),
    E.drawEdit && img.dataset.drawing ? btn('draw', 'Edit gambar', () => E.drawEdit(img)) : null,
    E.chartEdit && img.dataset.chart ? btn('bar_chart', 'Edit diagram', () => E.chartEdit(img)) : null,
    img.dataset.sig ? btn('signature', 'Ganti tanda tangan', () => replaceSignature(img)) : null,
    h('div', { class: 'tb-sep' }),
    btn('more_vert', 'Opsi gambar lainnya', e => { const r = e.currentTarget.getBoundingClientRect(); E.imgContext?.({ clientX: r.left, clientY: r.bottom + 4 }, img); }),
    btn('delete', 'Hapus gambar', removeSelected));
  bar.addEventListener('mousedown', e => e.preventDefault());
  document.body.append(bar);
  position();
}
function rebuild() {
  const img = selected();
  const pop = !!rotPop;
  frame?.remove(); bar?.remove(); frame = bar = null;
  if (img && E.mode !== 'view') build();
  if (pop && bar) { closeRotPop(); toggleRotPop(); } else if (rotPop) rotPop.sync();
}

/* ---------- Precise rotation & mirror panel (from the picture's menu) ---------- */
function toggleRotPop() {
  if (rotPop) return closeRotPop();
  const img = selected(); if (!img || !E.canEdit()) return;
  let recorded = false, saveT = 0;
  const cur = () => +img.dataset.rot || 0;
  const apply = v => {
    if (!isFinite(v)) return;
    if (!recorded) { E.hist.before(); recorded = true; }
    setRot(img, Math.round(v));
    position(); sync();
    clearTimeout(saveT); saveT = setTimeout(() => { E.changed(); recorded = false; }, 450);
  };
  const num = h('input', { class: 'tx rp-num', type: 'number', min: -180, max: 180, step: 1, inputmode: 'numeric', 'aria-label': 'Derajat rotasi' });
  const rng = h('input', { type: 'range', min: -180, max: 180, step: 1, 'aria-label': 'Rotasi', class: 'rp-rng' });
  num.addEventListener('input', () => { if (num.value !== '' && num.value !== '-') apply(+num.value); });
  num.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); closeRotPop(); } });
  rng.addEventListener('input', () => apply(+rng.value));
  const step = d => h('button', { type: 'button', class: 'ie-chip rp-st', onclick: () => apply(cur() + d), 'aria-label': (d > 0 ? 'Tambah ' : 'Kurangi ') + Math.abs(d) + '°' }, (d > 0 ? '+' : '−') + Math.abs(d) + '°');
  const chipB = (t, ic, fn, cls = '') => h('button', { type: 'button', class: 'ie-chip ' + cls, onclick: fn }, icon(ic, 'sm'), t);
  const fh = chipB('Cermin horizontal', 'flip', () => { flip('h', img); sync(); });
  const fv = chipB('Cermin vertikal', 'flip', () => { flip('v', img); sync(); }, 'rp-v');
  const sync = () => {
    const v = cur();
    if (document.activeElement !== num) num.value = v;
    rng.value = v;
    const f = img.dataset.flip || '';
    fh.classList.toggle('on', f.includes('h')); fv.classList.toggle('on', f.includes('v'));
    bar?.querySelector('[data-tip^="Cermin"]')?.classList.toggle('on', f.includes('h'));
  };
  rotPop = h('div', { class: 'rot-pop glass-strong', role: 'dialog', 'aria-label': 'Rotasi & cermin gambar' },
    h('div', { class: 'rp-h' }, icon('rotate_90_degrees_cw', 'sm'), 'Rotasi presisi', h('span', { class: 'muted small' }, '[ ] = 1°, Shift = 15°')),
    h('div', { class: 'rp-row' }, step(-15), step(-1), h('label', { class: 'rp-deg' }, num, h('span', null, '°')), step(1), step(15)),
    rng,
    h('div', { class: 'ie-chips' },
      chipB('90° kiri', 'rotate_left', () => apply(cur() - 90)), chipB('90° kanan', 'rotate_right', () => apply(cur() + 90)),
      chipB('180°', 'sync', () => apply(cur() + 180)), chipB('0°', 'restart_alt', () => apply(0))),
    h('div', { class: 'rp-h' }, icon('flip', 'sm'), 'Cermin / balik'),
    h('div', { class: 'ie-chips' }, fh, fv));
  rotPop.sync = sync;
  rotPop.addEventListener('mousedown', e => { if (e.target !== num) e.preventDefault(); });
  document.body.append(rotPop);
  sync();
  bar?.querySelector('[data-tip^="Rotasi presisi"]')?.classList.add('on');
  position();
  setTimeout(() => addEventListener('pointerdown', rotPopAway, true));
}
function rotPopAway(e) {
  if (rotPop?.contains(e.target) || bar?.contains(e.target) || e.target.closest?.('.img-frame')) return;
  closeRotPop();
}
function closeRotPop() {
  if (!rotPop) return;
  if (document.activeElement && rotPop.contains(document.activeElement)) document.activeElement.blur();
  rotPop.remove(); rotPop = null;
  removeEventListener('pointerdown', rotPopAway, true);
  bar?.querySelector('[data-tip^="Rotasi presisi"]')?.classList.remove('on');
}
const btn = (ic, tip, fn, on) => h('button', { class: 'ib sm' + (on ? ' on' : ''), 'data-tip': tip, 'aria-label': tip, 'aria-pressed': on ? 'true' : null, onclick: fn }, icon(ic));

export function deselect() {
  E.selImg?.classList.remove('sel');
  if (E.selImg && !E.selImg.className) E.selImg.removeAttribute('class');
  E.selImg = null;
  closeRotPop();
  barOn = false;
  frame?.remove(); bar?.remove(); frame = bar = null;
  removeEventListener('keydown', onKey, true);
}
export function position() {
  const img = selected();
  if (!img || !frame) { if (!img) deselect(); return; }
  const b = boxOf(img), rot = +img.dataset.rot || 0;
  Object.assign(frame.style, { left: b.left + 'px', top: b.top + 'px', width: b.w + 'px', height: b.h + 'px', rotate: rot ? rot + 'deg' : '' });
  frame.classList.toggle('small', b.w * E.zoom < 60 || b.h * E.zoom < 60);
  const dim = frame.querySelector('.dim');
  dim.textContent = `${(b.w * 2.54 / 96).toFixed(1)} × ${(b.h * 2.54 / 96).toFixed(1)} cm${rot ? ` · ${rot}°` : ''}`;
  if (!frame._busy) dim.style.display = 'none';
  if (bar) {
    const r = frame.getBoundingClientRect(), bb = bar.getBoundingClientRect();
    let y = r.top - bb.height - 40;
    if (y < 140) y = r.bottom + 10;
    if (y > innerHeight - bb.height - 8) y = Math.max(140, Math.min(innerHeight - bb.height - 8, r.top + 10));
    bar.style.left = Math.max(8, Math.min(innerWidth - bb.width - 8, r.left + r.width / 2 - bb.width / 2)) + 'px';
    bar.style.top = Math.max(8, y) + 'px';
    if (rotPop) {
      // beside the picture (right, else left) so the rotation stays visible; otherwise below/above it
      const pr = rotPop.getBoundingClientRect(), b2 = bar.getBoundingClientRect(), pw = pr.width, ph = pr.height;
      const cy = Math.max(8, Math.min(innerHeight - ph - 8, r.top + r.height / 2 - ph / 2));
      let px, py;
      if (r.right + 14 + pw < innerWidth - 8) { px = r.right + 14; py = cy; }
      else if (r.left - 14 - pw > 8) { px = r.left - 14 - pw; py = cy; }
      else {
        px = Math.max(8, Math.min(innerWidth - pw - 8, r.left + r.width / 2 - pw / 2));
        py = r.bottom + 12 + ph < innerHeight - 8 ? Math.max(r.bottom + 12, b2.bottom + 8) : Math.max(8, Math.min(r.top, b2.top) - ph - 10);
      }
      rotPop.style.left = px + 'px'; rotPop.style.top = py + 'px';
    }
  }
}
const pt = ev => ev.touches ? ev.touches[0] : ev;
function onFrameDown(e) {
  const k = e.target.dataset?.h;
  if (e.button === 2) return;
  if (k === 'rot') return startRotate(e);
  if (k) return startResize(e);
  if (e.target.classList.contains('mv')) startMove(e, selected());
}
// Called by the editor on mousedown over a floating image (which may lie under the text).
export function startMove(e, img) {
  if (!img || !isFloat(img)) return;
  e.preventDefault(); e.stopPropagation();
  if (selected() !== img) select(img);
  if (!E.canEdit()) return;
  const p0 = pt(e), z = E.zoom, g = E.geo, sc = E.canvas;
  const w = img.offsetWidth, hh = img.offsetHeight;
  const pg0 = +img.dataset.pg || 0, X0 = (pageBox(pg0).x || 0) + (+img.dataset.x || 0), Y0 = pageBox(pg0).top + (+img.dataset.y || 0);
  const s0 = { x: sc?.scrollLeft || 0, y: sc?.scrollTop || 0 };
  let moved = false, last = null, alt = false, raf = 0;
  // Pointer near the top/bottom (or left/right) edge of the view scrolls the pages, so a picture can be
  // dragged to any other page — the page under the picture's centre becomes its page.
  const edge = () => {
    raf = 0;
    if (!last || !sc) return;
    const r = sc.getBoundingClientRect(), M = 56, top = r.top + Math.max(M, (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 0) + 30);
    const sp = d => Math.sign(d) * Math.min(28, Math.ceil(Math.abs(d) / 2.5));
    let vy = 0, vx = 0;
    if (last.clientY < top) vy = sp(last.clientY - top); else if (last.clientY > r.bottom - M) vy = sp(last.clientY - (r.bottom - M));
    if (last.clientX < r.left + M) vx = sp(last.clientX - (r.left + M)); else if (last.clientX > r.right - M) vx = sp(last.clientX - (r.right - M));
    const y0 = sc.scrollTop, x0 = sc.scrollLeft;
    if (vy) sc.scrollTop += vy;
    if (vx) sc.scrollLeft += vx;
    if (sc.scrollTop !== y0 || sc.scrollLeft !== x0) { place(); raf = requestAnimationFrame(edge); }
    else if (vy || vx) raf = requestAnimationFrame(edge);
  };
  const place = () => {
    const dx = (last.clientX - p0.clientX + (sc ? sc.scrollLeft - s0.x : 0)) / z, dy = (last.clientY - p0.clientY + (sc ? sc.scrollTop - s0.y : 0)) / z;
    const ay = Y0 + dy;
    const pg = pageAtY(ay + hh / 2), b = pageBox(pg);
    let x = X0 + dx - (b.x || 0), y = ay - b.top;
    if (!alt) {   // snap to page edges, margins and centre
      const sx = [[0, 0], [g.ML, 0], [b.w - g.MR, w], [b.w, w], [b.w / 2, w / 2]], sy = [[0, 0], [g.MT, 0], [b.h - g.MB, hh], [b.h, hh], [b.h / 2, hh / 2]];
      const T = 6 / z;
      for (const [v, o] of sx) if (Math.abs(x + o - v) < T) { x = v - o; break; }
      for (const [v, o] of sy) if (Math.abs(y + o - v) < T) { y = v - o; break; }
    }
    if (w <= b.w) x = Math.max(0, Math.min(b.w - w, x)); else x = Math.max(b.w - w, Math.min(0, x));
    if (hh <= b.h) y = Math.max(0, Math.min(b.h - hh, y)); else y = Math.max(b.h - hh, Math.min(0, y));
    Object.assign(img.dataset, { pg, x: r1(x), y: r1(y) });
    imgStyle(img);
    position();
    const dim = frame?.querySelector('.dim');
    if (dim) { dim.style.display = ''; dim.textContent = `X ${(x * 2.54 / 96).toFixed(2)} cm · Y ${(y * 2.54 / 96).toFixed(2)} cm · hal. ${pg + 1}`; }
  };
  const mv = ev => {
    const p = pt(ev);
    if (!moved && Math.hypot(p.clientX - p0.clientX, p.clientY - p0.clientY) < 3) return;
    if (ev.cancelable) ev.preventDefault();
    if (!moved) { moved = true; E.hist.before(); frame && (frame._busy = true); document.body.classList.add('img-dragging'); }
    last = { clientX: p.clientX, clientY: p.clientY }; alt = ev.altKey;
    place();
    if (!raf) raf = requestAnimationFrame(edge);
  };
  const up = () => {
    removeEventListener('mousemove', mv); removeEventListener('mouseup', up); removeEventListener('touchmove', mv); removeEventListener('touchend', up);
    cancelAnimationFrame(raf); raf = 0; last = null;
    document.body.classList.remove('img-dragging');
    if (frame) { frame._busy = false; frame.querySelector('.dim').style.display = 'none'; }
    if (moved) { anchorToPage(img); E.changed(); position(); }
  };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
  addEventListener('touchmove', mv, { passive: false }); addEventListener('touchend', up);
}
function startResize(e) {
  const k = e.target.dataset?.h;
  if (!k) return;
  e.preventDefault(); e.stopPropagation();
  const img = selected(); if (!img) return;
  const fl = isFloat(img), z = E.zoom;
  const p0 = pt(e), w0 = img.offsetWidth, h0 = img.offsetHeight;
  const th = (+img.dataset.rot || 0) * Math.PI / 180, cos = Math.cos(th), sin = Math.sin(th);
  const sx = k.includes('e') ? 1 : k.includes('w') ? -1 : 0, sy = k.includes('s') ? 1 : k.includes('n') ? -1 : 0;
  const corner = sx && sy;
  const pg = +img.dataset.pg || 0, b = fl ? pageBox(pg) : null;
  const X0 = +img.dataset.x || 0, Y0 = +img.dataset.y || 0;
  const C = { x: X0 + w0 / 2, y: Y0 + h0 / 2 };
  const R = (x, y) => ({ x: x * cos - y * sin, y: x * sin + y * cos });
  const o = R(-sx * w0 / 2, -sy * h0 / 2), O = { x: C.x + o.x, y: C.y + o.y };
  const explicitH = !!img.style.height;
  E.hist.before();
  frame._busy = true;
  const dim = frame.querySelector('.dim'); dim.style.display = '';
  const maxW = fl ? b.w * 3 : contentWidth(img) * 1.5, maxH = fl ? b.h * 3 : 1e5;
  const mv = ev => {
    if (ev.cancelable) ev.preventDefault();
    const p = pt(ev);
    const dx = (p.clientX - p0.clientX) / z, dy = (p.clientY - p0.clientY) / z;
    const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
    let w = w0 + sx * lx, hh = h0 + sy * ly;
    if (corner && !ev.shiftKey) { const s = Math.max(12 / Math.min(w0, h0), 1 + (sx * lx / w0 + sy * ly / h0) / 2); w = w0 * s; hh = h0 * s; }
    if (!sx) w = w0; if (!sy) hh = h0;
    w = Math.max(12, Math.min(maxW, w)); hh = Math.max(12, Math.min(maxH, hh));
    img.style.width = r1(w) + 'px';
    if (fl || explicitH || sy && !sx || (corner && ev.shiftKey)) img.style.height = r1(hh) + 'px';
    else img.style.height = '';
    img.removeAttribute('width'); img.removeAttribute('height');
    if (fl) {
      const q = R(sx * w / 2, sy * hh / 2);   // opposite edge / corner stays where it was
      img.dataset.x = r1(O.x + q.x - w / 2);
      img.dataset.y = r1(O.y + q.y - hh / 2);
      imgStyle(img);
    }
    position(); dim.style.display = '';
  };
  const up = () => {
    removeEventListener('mousemove', mv); removeEventListener('mouseup', up); removeEventListener('touchmove', mv); removeEventListener('touchend', up);
    frame && (frame._busy = false); dim.style.display = 'none';
    E.changed();
  };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
  addEventListener('touchmove', mv, { passive: false }); addEventListener('touchend', up);
}
function startRotate(e) {
  e.preventDefault(); e.stopPropagation();
  const img = selected(); if (!img) return;
  const r = frame.getBoundingClientRect(), c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  E.hist.before();
  frame._busy = true;
  const dim = frame.querySelector('.dim');
  const mv = ev => {
    if (ev.cancelable) ev.preventDefault();
    const p = pt(ev);
    let a = Math.atan2(p.clientY - c.y, p.clientX - c.x) * 180 / Math.PI + 90;
    if (ev.shiftKey) a = Math.round(a / 15) * 15;
    else { const n = Math.round(a / 90) * 90; if (Math.abs(a - n) < 4) a = n; }
    setRot(img, Math.round(a));
    position(); dim.style.display = ''; dim.textContent = (+img.dataset.rot || 0) + '°';
  };
  const up = () => {
    removeEventListener('mousemove', mv); removeEventListener('mouseup', up); removeEventListener('touchmove', mv); removeEventListener('touchend', up);
    frame && (frame._busy = false); dim.style.display = 'none';
    E.changed(); position();
  };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
  addEventListener('touchmove', mv, { passive: false }); addEventListener('touchend', up);
}
// Ctrl/⌘ + scroll (or trackpad pinch) over the selected image = zoom the image itself.
let wheelT = 0;
export function onWheel(e) {
  const img = selected();
  if (!img || !(e.ctrlKey || e.metaKey) || !E.canEdit()) return false;
  e.preventDefault(); e.stopPropagation();
  if (!wheelT) E.hist.before();
  clearTimeout(wheelT); wheelT = setTimeout(() => { wheelT = 0; E.changed(); }, 350);
  scaleBy(Math.exp(-e.deltaY * .01), img, { record: false });
  return true;
}
function onKey(e) {
  const img = selected();
  if (!img || e.target.closest?.('input, textarea, select, .dlg, .menu') || E.mode === 'view') return;
  const fl = isFloat(img);
  if ((e.code === 'BracketLeft' || e.code === 'BracketRight') && !e.metaKey && !e.ctrlKey && !e.altKey && E.canEdit()) {
    e.preventDefault(); e.stopPropagation();
    if (!onKey.t) E.hist.before();
    clearTimeout(onKey.t); onKey.t = setTimeout(() => { onKey.t = 0; E.changed(); }, 500);
    setRot(img, (+img.dataset.rot || 0) + (e.code === 'BracketLeft' ? -1 : 1) * (e.shiftKey ? 15 : 1));
    position(); rotPop?.sync();
    const dim = frame?.querySelector('.dim');
    if (dim) { dim.style.display = ''; dim.textContent = (+img.dataset.rot || 0) + '°'; clearTimeout(onKey.d); onKey.d = setTimeout(() => { if (!frame?._busy) dim.style.display = 'none'; }, 900); }
    return;
  }
  if (e.key === 'Enter' && !barOn && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); showMenu(img); return; }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (fl && arrows[e.key] && !e.metaKey && !e.ctrlKey) {
    e.preventDefault(); e.stopPropagation();
    const [dx, dy] = arrows[e.key], st = e.shiftKey ? 10 : e.altKey ? .5 : 1;
    if (!onKey.t) E.hist.before();
    clearTimeout(onKey.t); onKey.t = setTimeout(() => { onKey.t = 0; E.changed(); }, 500);
    img.dataset.x = r1((+img.dataset.x || 0) + dx * st); img.dataset.y = r1((+img.dataset.y || 0) + dy * st);
    imgStyle(img); position();
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeSelected(); return; }
  if (fl && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
    // typing while a floating image is selected writes in its paragraph instead of replacing the image
    const r = document.createRange(); r.setStartAfter(img); r.collapse(true);
    deselect();
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
}
// Floating image under the pointer (front ones first; a behind-text one only where no text is hit).
export function hitFloat(e) {
  const x = e.clientX, y = e.clientY;
  const list = floats().filter(i => { const r = i.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
  if (!list.length) return null;
  list.sort((a, b) => (+getComputedStyle(b).zIndex || 0) - (+getComputedStyle(a).zIndex || 0));
  for (const img of list) {
    if (img.dataset.wrap === 'front') return img;
    if (e.altKey || !overText(x, y)) return img;
  }
  return null;
}
// True when the point is on text (a glyph, just after the end of a line, or the start of an empty line),
// so a click there places the caret instead of grabbing the picture behind it.
function overText(x, y) {
  const t = document.elementFromPoint(x, y);
  if (t && t !== E.body && !E.body.contains(t)) return true;   // UI, comments, header/footer…
  if (t?.closest?.('table, .toc, .eq, .chip, hr')) return true;
  const r = document.caretRangeFromPoint?.(x, y);
  const n = r?.startContainer;
  if (!n || !E.body.contains(n)) return false;
  const inY = b => y >= b.top - 1 && y <= b.bottom + 1;
  if (n.nodeType === 3) {
    for (const off of [r.startOffset - 1, r.startOffset]) {
      if (off < 0 || off >= n.length) continue;
      const q = document.createRange(); q.setStart(n, off); q.setEnd(n, off + 1);
      for (const b of q.getClientRects()) {
        if (!inY(b)) continue;
        if (x >= b.left - 1 && x <= b.right + 1) return true;
        if (off === r.startOffset - 1 && x > b.right && x <= b.right + 24) return true;   // just past the end of the line
      }
    }
    return false;
  }
  let el = n.childNodes[r.startOffset] || n.childNodes[r.startOffset - 1] || n;
  while (el?.tagName === 'IMG' && isFloat(el)) el = el.nextElementSibling || n;
  if (el === n && n.querySelector?.(':scope > br')) el = n.querySelector(':scope > br');
  const b = el.nodeType === 1 ? el.getBoundingClientRect() : null;
  if (!b || !b.height) return false;
  const left = el.tagName === 'BR' || el.tagName === 'IMG' ? b.left : (n.nodeType === 1 ? n.getBoundingClientRect().left : b.left);
  return inY(b) && x >= left - 8 && x <= left + 24;   // start of an empty line
}
// All floating images under a point (for "Pilih gambar di belakang teks").
export function floatsAt(x, y) {
  return floats().filter(i => { const r = i.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
}

/* ---------- Edits made by the image tools (crop, background, enhance) ---------- */
// Replaces the picture, keeping the first version in data-orig so "Kembalikan gambar asli" can undo every edit.
// box: {sx, sy, sw, sh} = part of the old picture (in its pixels) the new picture covers → keeps the visible scale.
export function applyEdit(img, dataUrl, nw, nh, box) {
  if (!img?.isConnected) return;
  E.hist.before();
  const w0 = img.offsetWidth, h0 = img.offsetHeight, ow = img.naturalWidth || nw, oh = img.naturalHeight || nh;
  if (!img.dataset.orig && img.dataset.asset) img.dataset.orig = img.dataset.asset;
  const id = E.addAsset(dataUrl);
  img.dataset.asset = id; img.src = E.assetURL(id);
  if (box && box.w) {
    img.style.width = r1(box.w) + 'px';
    if (img.style.height || isFloat(img)) img.style.height = r1(box.h) + 'px';
    if (isFloat(img)) { img.dataset.x = r1((+img.dataset.x || 0) + box.dx); img.dataset.y = r1((+img.dataset.y || 0) + box.dy); }
  } else if (box && (box.ow || ow) && (box.oh || oh)) {
    const kx = w0 / (box.ow || ow), ky = h0 / (box.oh || oh);
    const w = box.sw * kx, hh = box.sh * ky;
    img.style.width = r1(w) + 'px';
    if (img.style.height || isFloat(img)) img.style.height = r1(hh) + 'px';
    if (isFloat(img)) { img.dataset.x = r1((+img.dataset.x || 0) + box.sx * kx); img.dataset.y = r1((+img.dataset.y || 0) + box.sy * ky); }
  } else if (img.style.height && nw && nh) {
    img.style.height = r1(w0 * nh / nw) + 'px';
  }
  imgStyle(img);
  E.changed();
  img.decode?.().catch(() => { }).finally(() => { if (selected() === img) position(); });
}
export function restoreOriginal(img = selected()) {
  if (!img?.dataset.orig || !E.doc.assets[img.dataset.orig]) { toast('Gambar ini belum pernah diedit'); return; }
  E.hist.before();
  const id = img.dataset.orig; delete img.dataset.orig;
  img.dataset.asset = id; img.src = E.assetURL(id);
  img.decode?.().catch(() => { }).finally(() => {
    if (img.naturalWidth && (img.style.height || isFloat(img))) img.style.height = r1(img.offsetWidth * img.naturalHeight / img.naturalWidth) + 'px';
    E.changed(); if (selected() === img) position();
  });
}
function setWidth(w) {
  const img = selected(); if (!img) return;
  E.hist.before();
  const k = w / img.offsetWidth;
  img.style.width = Math.round(w) + 'px';
  if (img.style.height) img.style.height = Math.round(img.offsetHeight * k) + 'px';
  E.changed();
  requestAnimationFrame(position);
}
export const fitWidth = () => { const img = selected(); if (img) setWidth(isFloat(img) ? E.geo.PW - E.geo.ML - E.geo.MR : contentWidth(img)); };

export async function altText() {
  const img = selected(); if (!img) return;
  const t = await ask({ title: 'Teks alternatif', label: 'Deskripsi gambar untuk pembaca layar dan saat gambar gagal dimuat', value: img.alt, ok: 'Simpan' });
  if (t == null) return;
  E.hist.before(); img.alt = t; E.changed();
}
export function removeSelected() {
  const img = selected(); if (!img) return;
  E.hist.before();
  const par = img.parentNode;
  img.remove();
  if (par && par !== E.body && /^(P|H[1-6])$/.test(par.tagName) && !par.childNodes.length) par.innerHTML = '<br>';
  deselect();
  E.changed();
}
export async function replaceSelected(file) {
  const img = selected(); if (!img || !file) return;
  const d = await shrink(await readFile(file), file.type);
  E.hist.before();
  const id = E.addAsset(d);
  delete img.dataset.orig;
  img.dataset.asset = id; img.src = E.assetURL(id);
  img.decode?.().catch(() => { }).finally(() => {
    if (img.naturalWidth && (img.style.height || isFloat(img))) img.style.height = r1(img.offsetWidth * img.naturalHeight / img.naturalWidth) + 'px';
    E.changed(); if (selected() === img) position();
  });
}
/* ---------- Potong / salin / tempel & unduh ---------- */
// The copied picture keeps its source (data URL), size, layer, page position and rotation, so a paste in this
// editor gives the same picture back. data-adocs marks it as ours: Chrome's async clipboard drops <meta> tags.
const srcOf = img => (img.dataset.asset && E.doc.assets[img.dataset.asset]) || img.currentSrc || img.src;
export function clipHTML(img) {
  const c = img.cloneNode(false);
  c.classList.remove('sel');
  if (!c.className) c.removeAttribute('class');
  c.setAttribute('src', srcOf(img));
  for (const k of ['left', 'top', 'z-index', 'rotate', 'scale', '--pg', '--sx', '--sxl', '--sxr']) c.style.removeProperty(k);
  if (!c.style.width) c.style.width = r1(img.offsetWidth) + 'px';
  c.dataset.adocs = '1';
  return '<meta name="generator" content="amatu-docs">' + c.outerHTML;
}
export const isOwnHTML = html => /amatu-docs|data-adocs/.test(html || '');
async function pngOf(img) {
  const i = await loadImg(srcOf(img));
  const c = document.createElement('canvas');
  c.width = i.naturalWidth || img.offsetWidth; c.height = i.naturalHeight || img.offsetHeight;
  c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('png')), 'image/png'));
}
// Puts the picture on the system clipboard as HTML (for this editor, Word, Gmail…) and as PNG (for chat apps, Paint…).
async function writeClipboard(img, html) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  const item = types => new ClipboardItem(types);
  const text = new Blob([img.alt || ''], { type: 'text/plain' }), hb = new Blob([html], { type: 'text/html' });
  try { await navigator.clipboard.write([item({ 'text/html': hb, 'text/plain': text, 'image/png': pngOf(img) })]); return true; }
  catch { try { await navigator.clipboard.write([item({ 'text/html': hb, 'text/plain': text })]); return true; } catch { return false; } }
}
// ev = the copy/cut event (Ctrl/⌘+C / X); without it (menu) the async clipboard is used.
export async function copyImage(img = selected(), { cut = false, ev = null } = {}) {
  if (!img?.isConnected) return false;
  const html = clipHTML(img);
  E.imgClip = html;   // fallback for "Tempel" from the menu when the clipboard cannot be read
  let ok = false;
  if (ev?.clipboardData) {
    ev.preventDefault();
    ev.clipboardData.setData('text/html', html);
    ev.clipboardData.setData('text/plain', img.alt || '');
    ok = true;
  }
  const done = writeClipboard(img, html);   // adds the PNG copy (runs after the event's data is stored)
  if (cut && E.canEdit()) removeImage(img);
  if (!ok) ok = await done;
  toast(cut ? 'Gambar dipotong' : 'Gambar disalin');
  return ok;
}
export function removeImage(img) {
  if (!img?.isConnected) return;
  if (selected() !== img) select(img);
  removeSelected();
}
// Pastes sanitized HTML. A copied floating picture lands on the caret's page at its old spot (or a little offset
// when that spot is taken) and is selected; a selected picture is not replaced — the paste goes next to it.
export function pasteHTML(clean) {
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  const imgs = [...tpl.content.querySelectorAll('img')];
  const one = imgs.length === 1 && !tpl.content.textContent.trim() && !tpl.content.querySelector('table, hr, .eq, .chip') ? imgs[0] : null;
  const sel = selected();
  if (sel) {
    const r = document.createRange(); r.setStartAfter(sel); r.collapse(true);
    deselect();
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    E.lastRange = r.cloneRange(); E.lastEd = E.body;
  }
  if (!one || !isFloat(one) || E.doc.page.pageless) {
    if (one && isFloat(one)) for (const k of ['wrap', 'pg', 'x', 'y', 'z']) delete one.dataset[k];
    E.insertHTML(tpl.innerHTML);
    return;
  }
  E.restoreSel();
  const g = E.geo, w = parseFloat(one.style.width) || 200, hh = parseFloat(one.style.height) || w;
  let pg = sel && isFloat(sel) ? +sel.dataset.pg || 0 : (caretSpot()?.pg ?? (+one.dataset.pg || 0));
  pg = Math.max(0, Math.min(g.pages.length - 1, pg));
  const b = pageBox(pg);
  let x = +one.dataset.x || 0, y = +one.dataset.y || 0;
  const taken = (x, y) => floats().some(i => (+i.dataset.pg || 0) === pg && Math.abs((+i.dataset.x || 0) - x) < 4 && Math.abs((+i.dataset.y || 0) - y) < 4);
  for (let n = 0; n < 40 && taken(x, y); n++) { x += 16; y += 16; }
  x = w <= b.w ? Math.max(0, Math.min(b.w - w, x)) : 0;
  y = hh <= b.h ? Math.max(0, Math.min(b.h - hh, y)) : 0;
  const layer = one.dataset.wrap;
  Object.assign(one.dataset, { pg, x: r1(x), y: r1(y), z: topZ(layer) + 1, adnew: '1' });
  E.insertHTML(tpl.innerHTML);
  const img = E.body.querySelector('img[data-adnew]');
  if (!img) return;
  delete img.dataset.adnew;
  fixParent(img);
  anchorToPage(img);
  imgStyle(img);
  E.changed();
  requestAnimationFrame(() => select(img));
}
// Keeps a floating picture's anchor paragraph on the page the picture is shown on (like Word), so editing
// or deleting text on its old page no longer moves or removes it.
function anchorToPage(img) {
  const pg = +img.dataset.pg || 0;
  const cur = img.parentNode;
  const blocks = [...E.body.children].filter(el => /^(P|H[1-6])$/.test(el.tagName));
  const pageOf = el => pageAtY(boxOf(el).top + 1);
  if (cur && cur !== E.body && blocks.includes(cur) && pageOf(cur) === pg) return;
  let host = null;
  for (const el of blocks) { const p = pageOf(el); if (p === pg) { host = el; break; } if (p < pg) host = el; if (p > pg) break; }
  if (!host || host === cur) return;
  host.prepend(img);
  if (cur && cur !== E.body && /^(P|H[1-6])$/.test(cur.tagName) && !cur.childNodes.length) cur.innerHTML = '<br>';
}
// Downloads the picture as a file: the current (edited) version, or the original before crop / background / enhance.
export async function downloadImage(img = selected(), { original = false } = {}) {
  if (!img) return;
  const { downloadBlob, safeName, dataURLtoBlob } = await import('./ui.js');
  const id = original && img.dataset.orig ? img.dataset.orig : img.dataset.asset;
  const name = safeName(img.alt || E.doc?.title || 'Gambar').replace(/\.(png|jpe?g|gif|webp|svg)$/i, '') || 'Gambar';
  const ext = t => ({ 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/gif': 'gif', 'image/webp': 'webp' }[t] || 'png');
  try {
    let blob;
    const d = id && E.doc.assets[id];
    if (d) blob = dataURLtoBlob(d);
    else blob = await (await fetch(img.currentSrc || img.src)).blob();
    downloadBlob(blob, `${name}${original ? ' (asli)' : ''}.${ext(blob.type)}`);
    toast('Gambar diunduh');
  } catch {
    window.open(img.currentSrc || img.src, '_blank', 'noopener');
    toast('Gambar dibuka di tab baru — simpan dari sana');
  }
}
export { field };
