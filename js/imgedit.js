// Image tools for Amatu Docs: crop (select an area, zoom, rotate/flip), size & position & rotation,
// background removal (signatures, stamps, logos, flat backgrounds) and enhance (contrast, scan, photocopy).
// Everything runs on the device (canvas); the original picture stays in the document so it can be restored.
import { E } from './state.js';
import { h, icon, toast, dialog, debounce } from './ui.js';
import { cm2px, px2cm } from './docmodel.js';
import { removeBackground } from './signature.js';
import { imgStyle, pageBox } from './paginate.js';
import * as I from './images.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const r1 = v => Math.round(v * 10) / 10;
const cv = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; };
const ctx = c => c.getContext('2d', { willReadFrequently: true });

async function sourceCanvas(img, max = 4096) {
  const src = img.dataset.asset ? E.assetURL(img.dataset.asset) : img.currentSrc || img.src;
  const el = await new Promise((res, rej) => { const i = new Image(); if (!/^(blob|data):/.test(src)) i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const k = Math.min(1, max / Math.max(el.naturalWidth, el.naturalHeight));
  const c = cv(el.naturalWidth * k, el.naturalHeight * k);
  const x = ctx(c); x.imageSmoothingQuality = 'high'; x.drawImage(el, 0, 0, c.width, c.height);
  try { x.getImageData(0, 0, 1, 1); } catch { throw new Error('tainted'); }
  return c;
}
async function getSource(img) {
  try { return await sourceCanvas(img); }
  catch { toast('Gambar dari situs lain tidak bisa diedit. Unduh lalu unggah gambarnya ke dokumen.'); return null; }
}
const srcType = img => (E.doc.assets[img.dataset.asset] || '').slice(5, 15);
function hasAlpha(c) {
  const d = ctx(c).getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 4 * 7) if (d[i] < 250) return true;
  return false;
}
function encode(c, img, forcePng) {
  const png = forcePng || /png|gif|svg|webp/.test(srcType(img)) && hasAlpha(c);
  return png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', .92);
}
function scaled(c, max) {
  const k = Math.min(1, max / Math.max(c.width, c.height));
  if (k >= 1) return c;
  const o = cv(c.width * k, c.height * k), x = ctx(o); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, o.width, o.height);
  return o;
}
const slider = (label, min, max, val, step = 1, fmt = v => v) => {
  const out = h('span', { class: 'ie-v' }, fmt(val));
  const inp = h('input', { type: 'range', min, max, step, value: val });
  inp.addEventListener('input', () => { out.textContent = fmt(+inp.value); });
  const el = h('label', { class: 'ie-sl' }, h('span', { class: 'ie-l' }, label), inp, out);
  el.inp = inp; el.set = v => { inp.value = v; out.textContent = fmt(+v); };
  return el;
};
const ibtn = (ic, tip, fn, cls = '') => h('button', { type: 'button', class: 'ib sm ' + cls, 'data-tip': tip, 'aria-label': tip, onclick: fn }, icon(ic));

/* =================== Crop =================== */
const ASPECTS = [['free', 'Bebas'], ['orig', 'Asli'], ['1', '1 : 1'], ['1.3333', '4 : 3'], ['0.75', '3 : 4'], ['1.7778', '16 : 9'], ['0.5625', '9 : 16'], ['0.7071', 'A4 tegak'], ['1.4142', 'A4 mendatar']];
export async function cropDialog(img) {
  if (!img || !E.canEdit()) return;
  const orig = await getSource(img); if (!orig) return;
  let src = orig, quarter = 0, fh = false, fv = false;
  let crop = { x: 0, y: 0, w: src.width, h: src.height }, aspect = 'free', zoom = 1, fit = 1;
  const view = h('canvas', { class: 'ie-cv' });
  const box = h('div', { class: 'cr-box' }, h('div', { class: 'cr-grid' }), ...['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(k => h('i', { dataset: { h: k } })));
  const wrap = h('div', { class: 'cr-wrap' }, view, box);
  const stage = h('div', { class: 'cr-stage ie-checker' }, wrap);
  const info = h('span', { class: 'muted small' });
  const zl = slider('Zoom', 10, 800, 100, 1, v => v + '%');
  const asp = h('select', { class: 'tx', style: { width: 'auto' } }, ASPECTS.map(([v, l]) => h('option', { value: v }, l)));
  const ratio = () => aspect === 'free' ? 0 : aspect === 'orig' ? src.width / src.height : +aspect;
  const rebuildSrc = () => {
    const odd = quarter % 2;
    const c = cv(odd ? orig.height : orig.width, odd ? orig.width : orig.height), x = ctx(c);
    x.translate(c.width / 2, c.height / 2); x.rotate(quarter * Math.PI / 2); x.scale(fh ? -1 : 1, fv ? -1 : 1);
    x.drawImage(orig, -orig.width / 2, -orig.height / 2);
    src = c; crop = { x: 0, y: 0, w: src.width, h: src.height }; applyAspect(); drawView(); fitView();
  };
  const drawView = () => { const k = Math.min(1, 1600 / Math.max(src.width, src.height)); view.width = Math.round(src.width * k); view.height = Math.round(src.height * k); ctx(view).drawImage(src, 0, 0, view.width, view.height); };
  const sc = () => fit * zoom;
  const layout = () => {
    const s = sc();
    view.style.width = src.width * s + 'px'; view.style.height = src.height * s + 'px';
    Object.assign(box.style, { left: crop.x * s + 'px', top: crop.y * s + 'px', width: crop.w * s + 'px', height: crop.h * s + 'px' });
    info.textContent = `${Math.round(crop.w)} × ${Math.round(crop.h)} px`;
  };
  const fitView = () => { const sw = stage.clientWidth - 24 || 700, sh = stage.clientHeight - 24 || 420; fit = Math.min(sw / src.width, sh / src.height, 4); setZoom(1); };
  const setZoom = (z, ax, ay) => {
    const old = sc();
    zoom = clamp(z, .1, 8); zl.set(Math.round(zoom * 100));
    layout();
    if (ax != null) { const k = sc() / old; stage.scrollLeft = (stage.scrollLeft + ax) * k - ax; stage.scrollTop = (stage.scrollTop + ay) * k - ay; }
  };
  function applyAspect() {
    const r = ratio(); if (!r) return layout();
    let w = crop.w, hh = w / r;
    if (hh > crop.h) { hh = crop.h; w = hh * r; }
    if (w > src.width) { w = src.width; hh = w / r; }
    if (hh > src.height) { hh = src.height; w = hh * r; }
    crop = { x: clamp(crop.x + (crop.w - w) / 2, 0, src.width - w), y: clamp(crop.y + (crop.h - hh) / 2, 0, src.height - hh), w, h: hh };
    layout();
  }
  asp.onchange = () => { aspect = asp.value; applyAspect(); };
  zl.inp.addEventListener('input', () => setZoom(+zl.inp.value / 100));
  stage.addEventListener('wheel', e => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); const r = stage.getBoundingClientRect(); setZoom(zoom * Math.exp(-e.deltaY * .01), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  // drag: handle = resize, inside = move, elsewhere = draw a new selection
  wrap.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault();
    const s = sc(), wr = wrap.getBoundingClientRect();
    const P = ev => ({ x: clamp((ev.clientX - wr.left) / s, 0, src.width), y: clamp((ev.clientY - wr.top) / s, 0, src.height) });
    const p0 = P(e), c0 = { ...crop }, k = e.target.dataset?.h, r = ratio();
    const whole = crop.w >= src.width - 1 && crop.h >= src.height - 1;
    const mode = k ? 'size' : e.target.closest('.cr-box') && !whole ? 'move' : 'new';
    wrap.setPointerCapture(e.pointerId);
    const mv = ev => {
      const p = P(ev);
      if (mode === 'move') { crop.x = clamp(c0.x + p.x - p0.x, 0, src.width - c0.w); crop.y = clamp(c0.y + p.y - p0.y, 0, src.height - c0.h); }
      else {
        let x0, y0, x1, y1;
        if (mode === 'new') { x0 = p0.x; y0 = p0.y; x1 = p.x; y1 = p.y; }
        else {
          x0 = c0.x; y0 = c0.y; x1 = c0.x + c0.w; y1 = c0.y + c0.h;
          if (k.includes('w')) x0 = p.x; if (k.includes('e')) x1 = p.x; if (k.includes('n')) y0 = p.y; if (k.includes('s')) y1 = p.y;
        }
        let x = Math.min(x0, x1), y = Math.min(y0, y1), w = Math.abs(x1 - x0), hh = Math.abs(y1 - y0);
        if (r) {
          if (mode === 'size' && (k === 'n' || k === 's')) w = hh * r; else hh = w / r;
          if (mode === 'new' || k.includes('n')) y = (mode === 'new' ? (y1 < y0 ? y0 - hh : y0) : y1 - hh);
          if (mode === 'new' && x1 < x0) x = x0 - w;
          if (mode === 'size' && k.includes('w')) x = x1 - w;
          if (x + w > src.width) { w = src.width - x; hh = w / r; } if (y + hh > src.height) { hh = src.height - y; w = hh * r; }
          if (x < 0) x = 0; if (y < 0) y = 0;
        }
        if (w >= 4 && hh >= 4) crop = { x, y, w, h: hh };
      }
      layout();
    };
    const up = () => { wrap.removeEventListener('pointermove', mv); wrap.removeEventListener('pointerup', up); wrap.removeEventListener('pointercancel', up); };
    wrap.addEventListener('pointermove', mv); wrap.addEventListener('pointerup', up); wrap.addEventListener('pointercancel', up);
  });
  const tools = h('div', { class: 'ie-tools' },
    h('span', { class: 'ie-l' }, 'Rasio'), asp,
    h('div', { class: 'tb-sep' }),
    ibtn('rotate_left', 'Putar 90° ke kiri', () => { quarter = (quarter + 3) % 4; rebuildSrc(); }),
    ibtn('rotate_right', 'Putar 90° ke kanan', () => { quarter = (quarter + 1) % 4; rebuildSrc(); }),
    ibtn('flip', 'Balik horizontal', () => { fh = !fh; rebuildSrc(); }),
    ibtn('flip', 'Balik vertikal', () => { fv = !fv; rebuildSrc(); }, 'rot90'),
    h('div', { class: 'tb-sep' }),
    ibtn('zoom_out', 'Perkecil tampilan', () => setZoom(zoom / 1.25)), zl, ibtn('zoom_in', 'Perbesar tampilan', () => setZoom(zoom * 1.25)),
    ibtn('fit_screen', 'Paskan ke layar', () => setZoom(1)),
    h('div', { class: 'grow' }),
    h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { crop = { x: 0, y: 0, w: src.width, h: src.height }; applyAspect(); } }, icon('select_all', 'sm'), 'Pilih semua'));
  const body = h('div', { class: 'ie' }, tools, stage, h('div', { class: 'row' }, info, h('span', { class: 'muted small' }, '· Seret untuk memilih area · Ctrl/⌘ + gulir untuk zoom')));
  const ok = await dialog({
    title: 'Pangkas gambar', width: 'min(980px, calc(100vw - 24px))', body, cls: 'ie-dlg',
    buttons: [img.dataset.orig ? { label: 'Kembalikan asli', action: () => { I.restoreOriginal(img); return null; } } : null, { spacer: true }, { label: 'Batal', value: null }, { label: 'Pangkas', primary: true, value: true }].filter(Boolean),
    onOpen: () => { drawView(); requestAnimationFrame(fitView); },
  });
  if (!ok || !img.isConnected) return;
  const cx = Math.round(crop.x), cy = Math.round(crop.y), cw = Math.max(1, Math.round(crop.w)), ch = Math.max(1, Math.round(crop.h));
  const out = cv(cw, ch); ctx(out).drawImage(src, -cx, -cy);
  const w0 = img.offsetWidth, h0 = img.offsetHeight;
  if (quarter || fh || fv) {
    const k = Math.sqrt((w0 / orig.width) * (h0 / orig.height));
    I.applyEdit(img, encode(out, img), cw, ch, { w: cw * k, h: ch * k, dx: (w0 - cw * k) / 2, dy: (h0 - ch * k) / 2 });
  } else I.applyEdit(img, encode(out, img), cw, ch, { sx: cx, sy: cy, sw: cw, sh: ch, ow: orig.width, oh: orig.height });
}

/* =================== Size, position, rotation =================== */
export async function formatDialog(img) {
  if (!img || !E.canEdit()) return;
  const attrs = [...img.attributes].map(a => [a.name, a.value]), par = img.parentNode, next = img.nextSibling;
  E.hist.before();
  const n0 = E.hist.u.length;
  const quiet = fn => { const hb = E.hist.before, ch = E.changed; E.hist.before = () => { }; E.changed = () => E.paginate(); try { fn(); } finally { E.hist.before = hb; E.changed = ch; } };
  const cm = v => (Math.round(px2cm(v) * 100) / 100);
  const natW = img.naturalWidth || img.offsetWidth, natH = img.naturalHeight || img.offsetHeight;
  let lock = true;
  const num = (v, step = .1) => h('input', { class: 'tx', type: 'number', step, value: v, inputmode: 'decimal' });
  const W = num(cm(img.offsetWidth)), H = num(cm(img.offsetHeight)), S = num(Math.round(img.offsetWidth / natW * 100), 1);
  const lockT = h('label', { class: 'ie-chk' }, h('input', { type: 'checkbox', checked: true, onchange: e => { lock = e.target.checked; } }), 'Kunci rasio aspek');
  const modeSel = h('select', { class: 'tx' }, I.MODES.map(([k, l]) => h('option', { value: k, selected: I.modeOf(img) === k || null }, l)));
  const rot = slider('Rotasi', -180, 180, +img.dataset.rot || 0, 1, v => v + '°');
  const X = num(cm(+img.dataset.x || 0)), Y = num(cm(+img.dataset.y || 0)), PG = num((+img.dataset.pg || 0) + 1, 1);
  PG.min = 1; PG.max = E.pageCount;
  const posBox = h('div', { class: 'ie-grid3' }, lab('Halaman', PG), lab('Dari kiri kertas (cm)', X), lab('Dari atas kertas (cm)', Y));
  const placeRow = h('div', { class: 'ie-chips' },
    chip('Penuhi kertas', 'fullscreen', () => place('fill')), chip('Muat di kertas', 'fit_screen', () => place('fit')),
    chip('Penuhi area margin', 'crop_free', () => place('margins')), chip('Tengah horizontal', 'align_horizontal_center', () => place('cx')), chip('Tengah vertikal', 'align_vertical_center', () => place('cy')));
  const posSec = h('div', { class: 'ie-sec' }, h('div', { class: 'ie-h' }, 'Posisi di kertas'), posBox, placeRow);
  const refresh = () => {
    W.value = cm(img.offsetWidth); H.value = cm(img.offsetHeight); S.value = Math.round(img.offsetWidth / natW * 100);
    X.value = cm(+img.dataset.x || 0); Y.value = cm(+img.dataset.y || 0); PG.value = (+img.dataset.pg || 0) + 1;
    posSec.hidden = !I.isFloat(img); rot.set(+img.dataset.rot || 0);
    I.position();
  };
  const setSize = (w, hh) => {
    const fl = I.isFloat(img);
    img.style.width = r1(Math.max(8, w)) + 'px';
    if (fl || img.style.height || Math.abs(hh / w - natH / natW) > .002) img.style.height = r1(Math.max(8, hh)) + 'px'; else img.style.height = '';
    imgStyle(img); E.paginate(); requestAnimationFrame(refresh);
  };
  W.addEventListener('change', () => { const w = cm2px(+W.value || 0.2), hh = lock ? w * img.offsetHeight / img.offsetWidth : img.offsetHeight; setSize(w, hh); });
  H.addEventListener('change', () => { const hh = cm2px(+H.value || 0.2), w = lock ? hh * img.offsetWidth / img.offsetHeight : img.offsetWidth; setSize(w, hh); });
  S.addEventListener('change', () => { const k = (+S.value || 1) / 100; setSize(natW * k, (lock ? natH * k : img.offsetHeight)); });
  modeSel.onchange = () => { quiet(() => I.setMode(modeSel.value, img)); requestAnimationFrame(refresh); };
  rot.inp.addEventListener('input', () => { const v = +rot.inp.value; if (v) img.dataset.rot = v; else delete img.dataset.rot; imgStyle(img); I.position(); });
  const pos = () => {
    if (!I.isFloat(img)) return;
    const pg = clamp(Math.round(+PG.value || 1), 1, E.pageCount) - 1;
    Object.assign(img.dataset, { pg, x: r1(cm2px(+X.value || 0)), y: r1(cm2px(+Y.value || 0)) });
    imgStyle(img); requestAnimationFrame(refresh);
  };
  [X, Y, PG].forEach(i => i.addEventListener('change', pos));
  function place(k) { quiet(() => I.placeOnPage(k, img)); requestAnimationFrame(refresh); }
  const flips = h('div', { class: 'ie-chips' },
    chip('90° kiri', 'rotate_left', () => { quiet(() => I.rotateBy(-90, img)); refresh(); }), chip('90° kanan', 'rotate_right', () => { quiet(() => I.rotateBy(90, img)); refresh(); }),
    chip('Balik horizontal', 'flip', () => { quiet(() => I.flip('h', img)); }), chip('Balik vertikal', 'flip', () => { quiet(() => I.flip('v', img)); }),
    chip('Atur ulang', 'restart_alt', () => { quiet(() => I.resetRotation(img)); refresh(); }));
  const alt = h('input', { class: 'tx', value: img.alt || '', placeholder: 'Deskripsi untuk pembaca layar' });
  const sizeChips = h('div', { class: 'ie-chips' },
    chip('Ukuran asli', 'photo_size_select_actual', () => setSize(natW, natH)),
    chip('Lebar teks', 'fit_width', () => { const w = pageBox(0).w - E.geo.ML - E.geo.MR; setSize(w, w * img.offsetHeight / img.offsetWidth); }),
    chip('50%', 'zoom_out', () => setSize(img.offsetWidth / 2, img.offsetHeight / 2)), chip('200%', 'zoom_in', () => setSize(img.offsetWidth * 2, img.offsetHeight * 2)));
  const body = h('div', { class: 'ie ie-form' },
    h('div', { class: 'ie-sec' }, h('div', { class: 'ie-h' }, 'Tata letak teks'), modeSel),
    h('div', { class: 'ie-sec' }, h('div', { class: 'ie-h' }, 'Ukuran & zoom'), h('div', { class: 'ie-grid3' }, lab('Lebar (cm)', W), lab('Tinggi (cm)', H), lab('Skala dari asli (%)', S)), lockT, sizeChips,
      h('span', { class: 'muted small' }, `Ukuran asli gambar: ${natW} × ${natH} px`)),
    h('div', { class: 'ie-sec' }, h('div', { class: 'ie-h' }, 'Rotasi'), rot, flips),
    posSec,
    h('div', { class: 'ie-sec' }, h('div', { class: 'ie-h' }, 'Teks alternatif'), alt));
  refresh();
  const ok = await dialog({ title: 'Ukuran, posisi & rotasi', width: 'min(560px, calc(100vw - 24px))', body, cls: 'ie-dlg', buttons: [{ label: 'Batal', value: null }, { label: 'Terapkan', primary: true, value: true }] });
  if (!ok) {
    if (img.isConnected || par?.isConnected) {
      if (img.parentNode !== par && par?.isConnected) par.insertBefore(img, next?.parentNode === par ? next : null);
      for (const a of [...img.attributes]) img.removeAttribute(a.name);
      for (const [k, v] of attrs) img.setAttribute(k, v);
    }
    E.hist.u.length = Math.max(0, n0 - 1);
    E.paginate(); requestAnimationFrame(() => I.position());
    return;
  }
  E.hist.u.length = n0;
  img.alt = alt.value;
  E.changed();
  requestAnimationFrame(() => { if (I.selected() === img) { I.deselect(); I.select(img); } });
}
function lab(t, inp) { return h('label', { class: 'fx' }, h('span', { class: 'fx-l' }, t), inp); }
function chip(t, ic, fn) { return h('button', { type: 'button', class: 'ie-chip', onclick: fn }, icon(ic, 'sm'), t); }

/* =================== Remove background =================== */
export async function backgroundDialog(img) {
  if (!img || !E.canEdit()) return;
  const full = await getSource(img); if (!full) return;
  const prev = scaled(full, 760);
  const view = h('canvas', { class: 'ie-prev' });
  const stage = h('div', { class: 'ie-stage ie-checker' }, view);
  let mode = 'auto', color = null, showOrig = false, ink = '';
  const seg = h('div', { class: 'seg' });
  [['auto', 'Otomatis (tanda tangan, stempel, tulisan)', 'auto_awesome'], ['color', 'Pilih warna latar', 'colorize']].forEach(([v, l, ic]) => {
    const b = h('button', { type: 'button', class: v === mode ? 'on' : '' }, icon(ic, 'sm'), l);
    b.onclick = () => { mode = v; [...seg.children].forEach(c => c.classList.toggle('on', c === b)); autoBox.hidden = v !== 'auto'; colBox.hidden = v !== 'color'; run(); };
    seg.append(b);
  });
  const str = slider('Kekuatan', -40, 40, 0), spk = slider('Buang bintik', 0, 100, 50);
  const inkSel = h('select', { class: 'tx', style: { width: 'auto' } }, [['', 'Warna asli'], ['#111827', 'Hitam'], ['#1d3fae', 'Biru'], ['#b91c1c', 'Merah']].map(([v, l]) => h('option', { value: v }, l)));
  const trim = h('label', { class: 'ie-chk' }, h('input', { type: 'checkbox' }), 'Pangkas area kosong di tepi');
  const autoBox = h('div', { class: 'ie-sec' }, str, spk, h('div', { class: 'row' }, h('span', { class: 'ie-l' }, 'Warna tinta'), inkSel, h('div', { class: 'grow' }), trim),
    h('span', { class: 'muted small' }, 'Cocok untuk tanda tangan, stempel, logo atau tulisan di atas kertas. Bayangan & kertas tak rata ikut dihapus.'));
  const sw = h('span', { class: 'ie-swatch' });
  const tol = slider('Toleransi', 0, 100, 22), soft = slider('Haluskan tepi', 0, 30, 8);
  const edge = h('label', { class: 'ie-chk' }, h('input', { type: 'checkbox', checked: true }), 'Hanya area yang tersambung ke tepi gambar');
  const colBox = h('div', { class: 'ie-sec', hidden: true }, h('div', { class: 'row' }, h('span', { class: 'ie-l' }, 'Warna latar'), sw, h('span', { class: 'muted small' }, 'Klik pada gambar untuk memilih warna yang dihapus')), tol, soft, edge);
  const cmp = h('button', { type: 'button', class: 'btn btn-ghost' }, icon('compare', 'sm'), 'Tahan untuk lihat asli');
  const hold = v => { showOrig = v; paint(); };
  cmp.addEventListener('pointerdown', () => hold(true)); ['pointerup', 'pointerleave'].forEach(t => cmp.addEventListener(t, () => hold(false)));
  let result = null;
  const paint = () => { const c = showOrig ? prev : (result || prev); view.width = c.width; view.height = c.height; ctx(view).drawImage(c, 0, 0); };
  const cornerColor = c => { const d = ctx(c).getImageData(0, 0, c.width, c.height).data, W = c.width, Hh = c.height, pts = [[0, 0], [W - 1, 0], [0, Hh - 1], [W - 1, Hh - 1], [W >> 1, 0], [0, Hh >> 1]]; const s = [0, 0, 0]; for (const [x, y] of pts) { const q = (y * W + x) * 4; s[0] += d[q]; s[1] += d[q + 1]; s[2] += d[q + 2]; } return s.map(v => Math.round(v / pts.length)); };
  const setColor = c => { color = c; sw.style.background = `rgb(${c.join(',')})`; };
  setColor(cornerColor(prev));
  view.addEventListener('click', e => {
    if (mode !== 'color') return;
    const r = view.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * prev.width), y = Math.floor((e.clientY - r.top) / r.height * prev.height);
    const d = ctx(prev).getImageData(clamp(x, 0, prev.width - 1), clamp(y, 0, prev.height - 1), 1, 1).data;
    setColor([d[0], d[1], d[2]]); run();
  });
  const opts = () => ({ strength: +str.inp.value, specks: +spk.inp.value, color: inkSel.value || null, trim: trim.querySelector('input').checked, col: color, tol: +tol.inp.value, soft: +soft.inp.value, edge: edge.querySelector('input').checked });
  const process = (c, o) => mode === 'auto' ? autoBg(c, o) : colorBg(c, o);
  const run = debounce(() => { result = process(prev, opts()); paint(); }, 120);
  [str, spk, tol, soft].forEach(s => s.inp.addEventListener('input', run));
  [inkSel, trim.querySelector('input'), edge.querySelector('input')].forEach(i => i.addEventListener('change', run));
  const body = h('div', { class: 'ie' }, seg, stage, autoBox, colBox, h('div', { class: 'row' }, cmp));
  const ok = await dialog({ title: 'Hapus latar belakang', width: 'min(820px, calc(100vw - 24px))', body, cls: 'ie-dlg', buttons: [{ label: 'Batal', value: null }, { label: 'Hapus latar', primary: true, value: true }], onOpen: () => { result = process(prev, opts()); paint(); } });
  if (!ok || !img.isConnected) return;
  toast('Memproses gambar…', { ms: 1200 });
  await new Promise(r => setTimeout(r, 30));
  const src = mode === 'auto' ? scaled(full, 2000) : scaled(full, 3000);
  const o = opts(), out = process(src, o), k = full.width / src.width;
  const box = out._box ? { sx: out._box.x * k, sy: out._box.y * k, sw: out.width * k, sh: out.height * k, ow: full.width, oh: full.height } : null;
  I.applyEdit(img, out.toDataURL('image/png'), out.width, out.height, box);
}
function autoBg(c, o) {
  const r = removeBackground(c, { strength: o.strength, specks: o.specks, color: o.color });
  if (o.trim) { r.canvas._box = { x: r.x0 || 0, y: r.y0 || 0 }; return r.canvas; }
  const full = cv(c.width, c.height); full.getContext('2d').drawImage(r.canvas, r.x0 || 0, r.y0 || 0);
  return full;
}
function colorBg(c, o) {
  const W = c.width, Hh = c.height, im = ctx(c).getImageData(0, 0, W, Hh), d = im.data, [R, G, B] = o.col;
  const th = o.tol * 2.2, fe = Math.max(1, o.soft * 2.2), N = W * Hh;
  const dist = new Float32Array(N);
  for (let i = 0, q = 0; i < N; i++, q += 4) { const dr = d[q] - R, dg = d[q + 1] - G, db = d[q + 2] - B; dist[i] = Math.sqrt(dr * dr * .3 + dg * dg * .59 + db * db * .11) * 1.6; }
  let mask;
  if (o.edge) {
    mask = new Uint8Array(N); const st = [];
    const push = i => { if (!mask[i] && dist[i] < th + fe) { mask[i] = 1; st.push(i); } };
    for (let x = 0; x < W; x++) { push(x); push((Hh - 1) * W + x); }
    for (let y = 0; y < Hh; y++) { push(y * W); push(y * W + W - 1); }
    while (st.length) { const i = st.pop(), x = i % W; if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < N - W) push(i + W); }
  }
  for (let i = 0, q = 3; i < N; i++, q += 4) {
    if (mask && !mask[i]) continue;
    const a = clamp((dist[i] - th) / fe, 0, 1);
    d[q] = Math.round(d[q] * a);
  }
  const out = cv(W, Hh); out.getContext('2d').putImageData(im, 0, 0);
  return out;
}

/* =================== Enhance: contrast, scan, photocopy =================== */
const PRESETS = [
  ['none', 'Asli', {}],
  ['auto', 'Otomatis', { auto: 1, sharp: 20 }],
  ['clear', 'Jelas & tajam', { auto: 1, contrast: 12, sharp: 55, sat: 8 }],
  ['contrast', 'Kontras tinggi', { contrast: 45, sharp: 15 }],
  ['scan', 'Scan warna', { whiten: 90, contrast: 22, sat: 12, sharp: 35 }],
  ['scang', 'Scan abu-abu', { whiten: 95, gray: 1, contrast: 30, sharp: 35 }],
  ['copy', 'Fotokopi hitam-putih', { whiten: 100, gray: 1, bw: 1, bwT: 150, sharp: 25 }],
  ['gray', 'Abu-abu', { gray: 1, auto: 1 }],
  ['bright', 'Terang', { bright: 25, contrast: 8 }],
];
export async function enhanceDialog(img) {
  if (!img || !E.canEdit()) return;
  const full = await getSource(img); if (!full) return;
  const prev = scaled(full, 900);
  const view = h('canvas', { class: 'ie-prev' });
  const stage = h('div', { class: 'ie-stage ie-checker' }, view);
  const S = {
    bright: slider('Kecerahan', -100, 100, 0), contrast: slider('Kontras', -100, 100, 0), sat: slider('Saturasi', -100, 100, 0),
    sharp: slider('Ketajaman', 0, 100, 0), whiten: slider('Putihkan kertas', 0, 100, 0), bwT: slider('Ambang hitam-putih', 60, 230, 150),
  };
  const gray = h('label', { class: 'ie-chk' }, h('input', { type: 'checkbox' }), 'Abu-abu');
  const bw = h('label', { class: 'ie-chk' }, h('input', { type: 'checkbox' }), 'Hitam-putih (fotokopi)');
  const auto = h('label', { class: 'ie-chk' }, h('input', { type: 'checkbox' }), 'Level otomatis');
  let cur = 'none', showOrig = false, result = null;
  const pre = h('div', { class: 'ie-chips' });
  const params = () => ({ bright: +S.bright.inp.value, contrast: +S.contrast.inp.value, sat: +S.sat.inp.value, sharp: +S.sharp.inp.value, whiten: +S.whiten.inp.value, bwT: +S.bwT.inp.value, gray: gray.querySelector('input').checked, bw: bw.querySelector('input').checked, auto: auto.querySelector('input').checked });
  const setP = p => {
    for (const k of ['bright', 'contrast', 'sat', 'sharp', 'whiten']) S[k].set(p[k] || 0);
    S.bwT.set(p.bwT || 150);
    gray.querySelector('input').checked = !!p.gray; bw.querySelector('input').checked = !!p.bw; auto.querySelector('input').checked = !!p.auto;
    S.bwT.hidden = !p.bw;
  };
  for (const [k, l, p] of PRESETS) {
    const b = h('button', { type: 'button', class: 'ie-chip' + (k === cur ? ' on' : '') }, l);
    b.onclick = () => { cur = k; [...pre.children].forEach(c => c.classList.toggle('on', c === b)); setP(p); run(); };
    pre.append(b);
  }
  const paint = () => { const c = showOrig ? prev : (result || prev); view.width = c.width; view.height = c.height; ctx(view).drawImage(c, 0, 0); };
  const run = debounce(() => { S.bwT.hidden = !bw.querySelector('input').checked; result = enhance(prev, params()); paint(); }, 90);
  Object.values(S).forEach(s => s.inp.addEventListener('input', () => { [...pre.children].forEach(c => c.classList.remove('on')); run(); }));
  [gray, bw, auto].forEach(l => l.querySelector('input').addEventListener('change', () => { [...pre.children].forEach(c => c.classList.remove('on')); run(); }));
  const cmp = h('button', { type: 'button', class: 'btn btn-ghost' }, icon('compare', 'sm'), 'Tahan untuk lihat asli');
  cmp.addEventListener('pointerdown', () => { showOrig = true; paint(); }); ['pointerup', 'pointerleave'].forEach(t => cmp.addEventListener(t, () => { showOrig = false; paint(); }));
  S.bwT.hidden = true;
  const body = h('div', { class: 'ie ie-enh' },
    h('div', { class: 'ie-col' }, stage, h('div', { class: 'row' }, cmp)),
    h('div', { class: 'ie-col ie-side' }, h('div', { class: 'ie-h' }, 'Preset'), pre, h('div', { class: 'ie-h' }, 'Atur sendiri'), ...Object.values(S), h('div', { class: 'ie-chips' }, auto, gray, bw)));
  const ok = await dialog({ title: 'Tingkatkan gambar', width: 'min(1040px, calc(100vw - 24px))', body, cls: 'ie-dlg', buttons: [img.dataset.orig ? { label: 'Kembalikan asli', action: () => { I.restoreOriginal(img); return null; } } : null, { spacer: true }, { label: 'Batal', value: null }, { label: 'Terapkan', primary: true, value: true }].filter(Boolean), onOpen: () => paint() });
  if (!ok || !img.isConnected) return;
  const p = params();
  if (!p.bright && !p.contrast && !p.sat && !p.sharp && !p.whiten && !p.gray && !p.bw && !p.auto) return;
  toast('Memproses gambar…', { ms: 1200 });
  await new Promise(r => setTimeout(r, 30));
  const src = scaled(full, 3000), out = enhance(src, p);
  I.applyEdit(img, encode(out, img, hasAlpha(src)), out.width, out.height);
}
// Paper background estimate: brightest values in coarse blocks, widened and blurred, back at full size.
function paperMap(c) {
  const W = c.width, Hh = c.height, bs = Math.max(8, Math.round(Math.max(W, Hh) / 60));
  const gw = Math.ceil(W / bs), gh = Math.ceil(Hh / bs), d = ctx(c).getImageData(0, 0, W, Hh).data;
  const g = new Float32Array(gw * gh * 3);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const vals = [];
    for (let y = j * bs; y < Math.min(Hh, (j + 1) * bs); y += 2) for (let x = i * bs; x < Math.min(W, (i + 1) * bs); x += 2) { const q = (y * W + x) * 4; vals.push(q); }
    vals.sort((a, b) => (d[a] + d[a + 1] + d[a + 2]) - (d[b] + d[b + 1] + d[b + 2]));
    const q = vals[Math.floor(vals.length * .9)] ?? 0;
    for (let k = 0; k < 3; k++) g[(j * gw + i) * 3 + k] = d[q + k];
  }
  for (let it = 0; it < 3; it++) {   // dilate once (text-covered blocks), then smooth
    const t = g.slice();
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) for (let k = 0; k < 3; k++) {
      let s = 0, n = 0, m = 0;
      for (let y = Math.max(0, j - 1); y <= Math.min(gh - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(gw - 1, i + 1); x++) { const v = t[(y * gw + x) * 3 + k]; s += v; n++; if (v > m) m = v; }
      g[(j * gw + i) * 3 + k] = it === 0 ? m : s / n;
    }
  }
  const small = cv(gw, gh), sd = small.getContext('2d').createImageData(gw, gh);
  for (let i = 0; i < gw * gh; i++) { sd.data[i * 4] = g[i * 3]; sd.data[i * 4 + 1] = g[i * 3 + 1]; sd.data[i * 4 + 2] = g[i * 3 + 2]; sd.data[i * 4 + 3] = 255; }
  small.getContext('2d').putImageData(sd, 0, 0);
  const big = cv(W, Hh), bx = ctx(big); bx.imageSmoothingEnabled = true; bx.imageSmoothingQuality = 'high';
  bx.drawImage(small, -bs / 2 * (W / (gw * bs)), -bs / 2 * (Hh / (gh * bs)), W + bs * (W / (gw * bs)), Hh + bs * (Hh / (gh * bs)));
  return bx.getImageData(0, 0, W, Hh).data;
}
export function enhance(c, p) {
  const W = c.width, Hh = c.height, out = cv(W, Hh), x = ctx(out);
  x.drawImage(c, 0, 0);
  const im = x.getImageData(0, 0, W, Hh), d = im.data, N = W * Hh;
  // 1. scan: divide by paper colour → even white page, no shadows
  if (p.whiten > 0) {
    const bg = paperMap(c), s = p.whiten / 100;
    for (let q = 0; q < d.length; q += 4) for (let k = 0; k < 3; k++) {
      const v = d[q + k], b = Math.max(40, bg[q + k]);
      d[q + k] = clamp(v * (1 - s) + Math.min(255, v / b * 255) * s, 0, 255);
    }
  }
  // 2. auto levels (on brightness, keeps colours)
  if (p.auto) {
    const hist = new Uint32Array(256);
    for (let q = 0; q < d.length; q += 4) hist[(d[q] * 77 + d[q + 1] * 150 + d[q + 2] * 29) >> 8]++;
    let lo = 0, hi = 255, acc = 0;
    for (; lo < 255; lo++) { acc += hist[lo]; if (acc > N * .005) break; }
    acc = 0; for (; hi > 0; hi--) { acc += hist[hi]; if (acc > N * .005) break; }
    if (hi - lo > 20) { const k = 255 / (hi - lo); for (let q = 0; q < d.length; q += 4) for (let j = 0; j < 3; j++) d[q + j] = clamp((d[q + j] - lo) * k, 0, 255); }
  }
  // 3. brightness / contrast / saturation / grey
  const cf = p.contrast >= 0 ? 1 + p.contrast / 50 : 1 + p.contrast / 100, br = p.bright * 1.28, sf = 1 + p.sat / 100;
  if (p.bright || p.contrast || p.sat || p.gray) for (let q = 0; q < d.length; q += 4) {
    let r = d[q], g = d[q + 1], b = d[q + 2];
    const l = r * .299 + g * .587 + b * .114;
    if (p.gray) r = g = b = l; else if (p.sat) { r = l + (r - l) * sf; g = l + (g - l) * sf; b = l + (b - l) * sf; }
    d[q] = clamp((r - 128) * cf + 128 + br, 0, 255); d[q + 1] = clamp((g - 128) * cf + 128 + br, 0, 255); d[q + 2] = clamp((b - 128) * cf + 128 + br, 0, 255);
  }
  // 4. sharpen (unsharp mask, 3×3)
  if (p.sharp > 0) {
    const a = p.sharp / 40, src = new Uint8ClampedArray(d);
    for (let y = 1; y < Hh - 1; y++) for (let xx = 1; xx < W - 1; xx++) {
      const q = (y * W + xx) * 4;
      for (let k = 0; k < 3; k++) {
        const bl = (src[q + k - 4] + src[q + k + 4] + src[q + k - W * 4] + src[q + k + W * 4] + src[q + k] * 4) / 8;
        d[q + k] = clamp(src[q + k] + (src[q + k] - bl) * a, 0, 255);
      }
    }
  }
  // 5. photocopy: soft threshold to pure black & white
  if (p.bw) {
    const T = p.bwT || 150;
    for (let q = 0; q < d.length; q += 4) {
      const l = d[q] * .299 + d[q + 1] * .587 + d[q + 2] * .114, v = clamp((l - (T - 14)) / 28, 0, 1) * 255;
      d[q] = d[q + 1] = d[q + 2] = v;
    }
  }
  x.putImageData(im, 0, 0);
  return out;
}

/* =================== Entry =================== */
export function imageTool(kind, img) {
  if (!img) return;
  if (kind === 'crop') return cropDialog(img);
  if (kind === 'format') return formatDialog(img);
  if (kind === 'bg') return backgroundDialog(img);
  if (kind === 'enhance') return enhanceDialog(img);
}
