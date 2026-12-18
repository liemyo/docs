// Text boxes ("Kotak teks"): a box of rich text that floats on a page and can be dragged anywhere — to another
// spot, another page — like a picture in front of the text (Word / Google Docs text box).
// Saved as a top-level child of the body:
//   <div class="tbox" contenteditable="false" data-pg data-x data-y data-w data-h data-z [data-wrap="behind"]>
//     <div class="tbox-in" contenteditable="true"><p>…</p></div></div>
// data-pg/x/y = page and px from that page's top-left corner, data-w = width, data-h = minimum height (the box grows
// with its text). Pagination skips it; paginate.layoutFloats() places it (tboxStyle). Its DOM position does not matter.
// The thin ring around the box (the wrapper's ::after) is the handle: drag it to move, drag a corner / edge to resize,
// right-click it for options. Click inside to type.
import { E } from './state.js';
import { h, icon, openMenu, closeMenus, palette, toast } from './ui.js';
import { clientToPage, pageBox, pageVis, tboxStyle, fromVis } from './paginate.js';
import { targetSpot } from './images.js';
import * as Img from './images.js';

const r1 = v => Math.round(v * 10) / 10;
const MIN_W = 36, MIN_H = 22, EDGE = 7;
let cur = null;          // box selected as an object (frame), not being typed in

export const isBox = el => !!el?.classList?.contains('tbox');
export const boxOf = el => el?.closest?.('.tbox') || null;
export const all = () => [...(E.body?.querySelectorAll('.tbox') || [])];
export const selectedBox = () => (cur?.isConnected ? cur : null);
const innerOf = b => b.querySelector(':scope > .tbox-in');
const topZ = () => Math.max(0, ...all().map(b => +b.dataset.z || 0));

/* ---------------- Insert ---------------- */
function make({ pg, x, y, w, hh, html, style }) {
  const b = h('div', { class: 'tbox', contenteditable: 'false' });
  Object.assign(b.dataset, { pg: String(pg), x: String(r1(x)), y: String(r1(y)), w: String(r1(w)), h: String(r1(hh)), z: String(topZ() + 1) });
  if (style) b.setAttribute('style', style);   // default: transparent, no border (both can be set from the box menu)
  const inner = h('div', { class: 'tbox-in', contenteditable: 'true' });
  inner.innerHTML = html || '<p>Kotak teks</p>';
  b.append(inner);
  return b;
}
// Puts the box in the body next to the first block shown on its page (so a Word export anchors it on that page).
function place(b) {
  const pg = +b.dataset.pg || 0, po = E.pageOf;
  const host = [...E.body.children].find(el => !isBox(el) && (po?.get(el) ?? po?.get(el.firstElementChild)) === pg);
  if (host) host.before(b); else E.body.append(b);
}
export function insertTextbox() {
  if (!E.canEdit()) return;
  if (E.hfEditing) { toast('Keluar dari header/footer dulu untuk menyisipkan kotak teks'); return; }
  E.restoreSel();
  const g = E.geo;
  const r = E.range();
  const inBox = boxOf(r?.startContainer?.parentElement || r?.startContainer);
  let sp = inBox ? null : targetSpot();
  if (!sp) sp = { pg: inBox ? +inBox.dataset.pg || 0 : (E.caretPage?.() ?? 0), x: g.ML, y: g.MT };
  const b0 = pageBox(sp.pg);
  const w = Math.min(260, b0.w - 20), hh = 64;
  let x = sp.x, y = sp.y;
  if (inBox) { x = (+inBox.dataset.x || 0) + 24; y = (+inBox.dataset.y || 0) + 24; }
  x = Math.max(0, Math.min(b0.w - w, x));
  y = Math.max(0, Math.min((g.pageless ? 1e7 : b0.h) - hh, y));
  E.hist.before();
  const b = make({ pg: sp.pg, x, y, w, hh });
  place(b);
  tboxStyle(b);
  editText(b, true);
  E.changed();
  hint();
}
let hinted = false;
function hint() {
  if (hinted) return;
  hinted = true;
  toast('Kotak teks: seret garis tepinya untuk memindahkan, tarik sudut/sisi untuk mengubah ukuran, klik kanan tepi untuk opsi', { ms: 6000 });
}

/* ---------------- Selection ---------------- */
export function select(b) {
  if (!b || !E.body.contains(b)) return;
  if (cur && cur !== b) cur.classList.remove('on');
  Img.selected() && Img.deselect();
  cur = b;
  b.classList.add('on');
  // the toolbar (font, size, colour, bold…) now acts on ALL the text of the box
  const inner = innerOf(b);
  if (inner) {
    const r = document.createRange();
    r.selectNodeContents(inner);
    E.lastRange = r; E.lastEd = inner;
    E.updateToolbar?.();
  }
}
export function deselect() {
  if (!cur) return;
  cur.classList.remove('on');
  cur = null;
}
// Caret into the box (all = select its whole text, so typing replaces "Kotak teks").
export function editText(b, all = false) {
  const inner = innerOf(b);
  if (!inner) return;
  deselect();
  inner.focus({ preventScroll: true });
  const r = document.createRange();
  r.selectNodeContents(inner);
  if (!all) r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  E.lastRange = r.cloneRange(); E.lastEd = inner;
}
function blurText() {
  const ae = document.activeElement;
  if (ae && ae.closest?.('.tbox-in')) ae.blur();
  getSelection().removeAllRanges();
}

/* ---------------- Edit operations ---------------- */
function edit(fn, b = selectedBox()) {
  if (!b || !E.canEdit()) return;
  E.hist.before();
  fn(b);
  tboxStyle(b);
  E.changed();
}
export function removeBox(b = selectedBox()) {
  if (!b || !E.canEdit()) return;
  E.hist.before();
  if (cur === b) cur = null;
  b.remove();
  E.changed();
}
export function duplicate(b = selectedBox()) {
  if (!b || !E.canEdit()) return;
  E.hist.before();
  const pb = pageBox(+b.dataset.pg || 0);
  const c = b.cloneNode(true);
  c.classList.remove('on');
  c.dataset.x = String(r1(Math.min(pb.w - b.offsetWidth, (+b.dataset.x || 0) + 16)));
  c.dataset.y = String(r1((+b.dataset.y || 0) + 16));
  c.dataset.z = String(topZ() + 1);
  b.after(c);
  tboxStyle(c);
  E.changed();
  select(c);
}
function setLayer(b, layer) {
  edit(x => {
    if (layer === 'behind') x.dataset.wrap = 'behind'; else delete x.dataset.wrap;
    x.dataset.z = String(topZ() + 1);
  }, b);
}
function setBorder(b, wpx, color) {
  edit(x => {
    if (!wpx) { x.style.removeProperty('border'); return; }
    const c = color || x.style.borderColor || '#000000';
    x.style.border = `${wpx}px solid ${c}`;
  }, b);
}
function setFill(b, c) { edit(x => { if (c) x.style.backgroundColor = c; else x.style.removeProperty('background-color'); }, b); }
function setPad(b, k) { edit(x => { const inn = innerOf(x); if (inn) { if (k == null) inn.style.removeProperty('padding'); else inn.style.padding = `${k}px ${Math.round(k * 1.4)}px`; if (!inn.getAttribute('style')) inn.removeAttribute('style'); } }, b); }
function alignOnPage(b, kind) {
  edit(x => {
    const g = E.geo, pb = pageBox(+x.dataset.pg || 0), w = x.offsetWidth, hh = x.offsetHeight;
    if (kind === 'cx') x.dataset.x = String(r1((pb.w - w) / 2));
    if (kind === 'cy') x.dataset.y = String(r1((pb.h - hh) / 2));
    if (kind === 'ml') x.dataset.x = String(r1(g.ML));
    if (kind === 'mr') x.dataset.x = String(r1(pb.w - g.MR - w));
    if (kind === 'fullw') { x.dataset.x = String(r1(g.ML)); x.dataset.w = String(r1(pb.w - g.ML - g.MR)); }
  }, b);
}

/* ---------------- Menu ---------------- */
export function menuItems(b) {
  const behind = b.dataset.wrap === 'behind';
  const bw = parseFloat(b.style.borderWidth) || 0;
  const colorSub = (label, ic, value, onPick, reset) => ({ label, icon: ic, subCls: 'pop', sub: () => [{ el: () => palette({ value, reset, onPick: c => { closeMenus(0); onPick(c); } }) }] });
  return [
    { label: 'Edit teks', icon: 'edit', run: () => editText(b) },
    { sep: true },
    { label: 'Di depan teks', icon: 'flip_to_front', checked: () => !behind, run: () => setLayer(b, 'front') },
    { label: 'Di belakang teks', icon: 'flip_to_back', checked: () => behind, run: () => setLayer(b, 'behind') },
    { sep: true },
    colorSub('Warna isian', 'format_color_fill', b.style.backgroundColor || '', c => setFill(b, c), 'Transparan'),
    { label: 'Garis tepi', icon: 'border_style', sub: () => [
      { label: 'Tanpa garis', icon: 'border_clear', checked: () => !bw, run: () => setBorder(b, 0) },
      { label: 'Tipis (1 px)', icon: 'check_box_outline_blank', checked: () => bw === 1, run: () => setBorder(b, 1) },
      { label: 'Sedang (2 px)', icon: 'crop_square', checked: () => bw === 2, run: () => setBorder(b, 2) },
      { label: 'Tebal (3 px)', icon: 'square', checked: () => bw === 3, run: () => setBorder(b, 3) },
      { sep: true },
      colorSub('Warna garis', 'border_color', b.style.borderColor || '#000000', c => setBorder(b, bw || 1, c || '#000000')),
    ] },
    { label: 'Jarak tepi dalam', icon: 'padding', sub: () => [
      { label: 'Rapat', run: () => setPad(b, 2) }, { label: 'Normal', run: () => setPad(b, null) }, { label: 'Lega', run: () => setPad(b, 12) },
    ] },
    { label: 'Posisi di halaman', icon: 'align_horizontal_center', sub: () => [
      { label: 'Tengah mendatar', icon: 'align_horizontal_center', run: () => alignOnPage(b, 'cx') },
      { label: 'Tengah tegak', icon: 'align_vertical_center', run: () => alignOnPage(b, 'cy') },
      { label: 'Rata margin kiri', icon: 'align_horizontal_left', run: () => alignOnPage(b, 'ml') },
      { label: 'Rata margin kanan', icon: 'align_horizontal_right', run: () => alignOnPage(b, 'mr') },
      { label: 'Selebar area teks', icon: 'width_full', run: () => alignOnPage(b, 'fullw') },
    ] },
    { sep: true },
    { label: 'Duplikat', icon: 'content_copy', run: () => duplicate(b) },
    { label: 'Hapus kotak teks', icon: 'delete', run: () => removeBox(b) },
  ];
}
function showMenu(b, x, y) {
  if (!E.canEdit()) return;
  select(b);
  openMenu({ x, y }, menuItems(b));
}

/* ---------------- Drag: move & resize ---------------- */
// Which handle a point on the ring is: 'move' or a compass edge/corner.
function zoneAt(b, cx, cy) {
  const r = b.getBoundingClientRect(), z = E.zoom || 1, k = EDGE * z;
  const L = cx < r.left + k, R = cx > r.right - k, T = cy < r.top + k, B = cy > r.bottom - k;
  // handles sit on the corners and on the middle of every side; the rest of the ring moves the box
  const midX = Math.abs(cx - (r.left + r.width / 2)) < 8 * z, midY = Math.abs(cy - (r.top + r.height / 2)) < 8 * z;
  if (T && L) return 'nw'; if (T && R) return 'ne'; if (B && L) return 'sw'; if (B && R) return 'se';
  if (T && midX) return 'n'; if (B && midX) return 's'; if (L && midY) return 'w'; if (R && midY) return 'e';
  return 'move';
}
const CURSOR = { move: 'move', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };
const visOf = (cx, cy) => { const pr = E.pages.getBoundingClientRect(), z = E.zoom || 1; return { X: (cx - pr.left) / z, Y: (cy - pr.top) / z }; };

function startDrag(e, b) {
  const zone = zoneAt(b, e.clientX, e.clientY);
  const z = E.zoom || 1;
  const pg0 = +b.dataset.pg || 0, v0 = pageVis(pg0);
  const st = { x: +b.dataset.x || 0, y: +b.dataset.y || 0, w: b.offsetWidth, hh: b.offsetHeight };
  const p0 = visOf(e.clientX, e.clientY);
  const off = { dx: v0.x + st.x - p0.X, dy: v0.y + st.y - p0.Y };   // box corner − pointer (shown space)
  let moved = false, last = { cx: e.clientX, cy: e.clientY }, raf = 0, scrollV = 0;
  const g = E.geo;
  const apply = () => {
    const { cx, cy } = last;
    if (zone === 'move') {
      const p = visOf(cx, cy);
      const X = p.X + off.dx, Y = p.Y + off.dy;
      const at = fromVis(X + st.w / 2, Y + Math.min(st.hh / 2, 20));   // page under the box's top-centre
      const v = pageVis(at.pg), pb = pageBox(at.pg), ph = g.pageless ? 1e7 : pb.h;
      let x = X - v.x, y = Y - v.y;
      x = Math.max(0, Math.min(pb.w - st.w, x));
      y = Math.max(0, Math.min(ph - st.hh, y));
      // gentle snap: page centre and margins
      const sn = 5 / z;
      for (const t of [g.ML, (pb.w - st.w) / 2, pb.w - g.MR - st.w]) if (Math.abs(x - t) < sn) x = t;
      for (const t of [g.MT, (ph - st.hh) / 2]) if (!g.pageless && Math.abs(y - t) < sn) y = t;
      Object.assign(b.dataset, { pg: String(at.pg), x: String(r1(x)), y: String(r1(y)) });
    } else {
      const dx = (cx - e.clientX) / z, dy = (cy - e.clientY) / z, pb = pageBox(pg0);
      let { x, y, w, hh } = st;
      if (zone.includes('e')) w = Math.max(MIN_W, Math.min(pb.w - x, st.w + dx));
      if (zone.includes('w')) { const nx = Math.max(0, Math.min(st.x + st.w - MIN_W, st.x + dx)); w = st.w + st.x - nx; x = nx; }
      if (zone.includes('s')) hh = Math.max(MIN_H, st.hh + dy);
      if (zone.includes('n')) { const ny = Math.max(0, Math.min(st.y + st.hh - MIN_H, st.y + dy)); hh = st.hh + st.y - ny; y = ny; }
      Object.assign(b.dataset, { x: String(r1(x)), y: String(r1(y)), w: String(r1(w)), h: String(r1(hh)) });
    }
    tboxStyle(b);
  };
  // keep scrolling while the pointer is held near the top / bottom of the canvas, so a box can travel to any page
  const tick = () => {
    raf = 0;
    if (!scrollV) return;
    E.canvas.scrollTop += scrollV;
    apply();
    raf = requestAnimationFrame(tick);
  };
  const onMove = ev => {
    last = { cx: ev.clientX, cy: ev.clientY };
    if (!moved) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      moved = true;
      E.hist.before();
      b.classList.add('drag');
      document.documentElement.style.cursor = CURSOR[zone];
    }
    const cr = E.canvas.getBoundingClientRect(), m = 36;
    scrollV = zone === 'move' ? (ev.clientY < cr.top + m ? -14 : ev.clientY > cr.bottom - m ? 14 : 0) : 0;
    if (scrollV && !raf) raf = requestAnimationFrame(tick);
    apply();
  };
  const onUp = () => {
    removeEventListener('pointermove', onMove, true);
    removeEventListener('pointerup', onUp, true);
    removeEventListener('pointercancel', onUp, true);
    cancelAnimationFrame(raf); raf = 0; scrollV = 0;
    document.documentElement.style.cursor = '';
    b.classList.remove('drag');
    if (moved) {
      // keep the box next to a block of its (new) page, for Word export
      if (+b.dataset.pg !== pg0) place(b);
      tboxStyle(b);
      E.changed();
    }
  };
  addEventListener('pointermove', onMove, true);
  addEventListener('pointerup', onUp, true);
  addEventListener('pointercancel', onUp, true);
}

/* ---------------- Events ---------------- */
// A box in the header / footer zone sits under the header-footer layer, which gets the pointer first: find the box
// from the point instead. Returns { b, ring } or null.
function boxAt(cx, cy) {
  const k = EDGE * (E.zoom || 1);
  const list = all().filter(b => b.dataset.wrap !== 'behind').filter(b => {
    const r = b.getBoundingClientRect();
    return cx >= r.left - k && cx <= r.right + k && cy >= r.top - k && cy <= r.bottom + k;
  }).sort((a, b) => (+b.dataset.z || 0) - (+a.dataset.z || 0));
  const b = list[0];
  if (!b) return null;
  const r = b.getBoundingClientRect(), in2 = cx > r.left + 1.5 && cx < r.right - 1.5 && cy > r.top + 1.5 && cy < r.bottom - 1.5;
  return { b, ring: !in2 };
}
// What the pointer is on: { b, ring } (ring = the handle around the box) or null.
function hit(e) {
  const t = e.target, b = boxOf(t);
  if (b && E.body.contains(b)) return { b, ring: t === b };
  if (!E.body.contains(t) && E.pages?.contains(t)) return boxAt(e.clientX, e.clientY);
  return null;
}
// Caret at a point of a box's text that is covered by another layer (the header / footer zone).
function caretAt(b, cx, cy) {
  const hidden = [];
  let r = null;
  for (let i = 0; i < 6; i++) {
    const el = document.elementFromPoint(cx, cy);
    if (!el || b.contains(el)) break;
    hidden.push([el, el.style.pointerEvents]); el.style.pointerEvents = 'none';
  }
  try { r = document.caretRangeFromPoint?.(cx, cy) || null; } catch { }
  for (const [el, v] of hidden.reverse()) el.style.pointerEvents = v;
  const inner = innerOf(b);
  if (!r || !inner?.contains(r.startContainer)) { editText(b); return; }
  deselect();
  inner.focus({ preventScroll: true });
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  E.lastRange = r.cloneRange(); E.lastEd = inner;
}
function onPointerDown(e) {
  if (E.dead || !E.body) return;
  const t = e.target, hb = hit(e), b = hb?.b;
  if (!b) {
    if (cur && !t.closest?.('.menu, .pal, .dlg')) deselect();
    return;
  }
  if (!hb.ring && !E.body.contains(t)) {   // text of a box under the header / footer layer
    if (!E.canEdit() || E.hfEditing || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (Img.selected()) Img.deselect();
    caretAt(b, e.clientX, e.clientY);
    return;
  }
  if (!hb.ring) {   // inside the text: let the browser place the caret
    if (cur && cur !== b) deselect();
    if (cur === b) deselect();
    if (Img.selected()) Img.deselect();
    return;
  }
  // on the ring
  if (!E.canEdit() || E.hfEditing) return;
  e.preventDefault(); e.stopPropagation();
  closeMenus(0);
  blurText();
  select(b);
  if (e.button === 2) return;
  if (e.button !== 0) return;
  if (e.detail >= 2) { editText(b); return; }
  startDrag(e, b);
}
let hoverOn = null;   // element whose cursor we set (a box under the header / footer layer)
function onHover(e) {
  if (E.dead || !E.canEdit() || !E.pages || e.buttons) return;
  const hb = hit(e);
  const under = hb && !E.body.contains(e.target) ? e.target : null;
  if (hoverOn && hoverOn !== under) { hoverOn.style.cursor = ''; if (!hoverOn.getAttribute('style')) hoverOn.removeAttribute('style'); hoverOn = null; }
  if (!hb) return;
  if (hb.ring) {
    const c = CURSOR[zoneAt(hb.b, e.clientX, e.clientY)];
    if (E.pages.style.getPropertyValue('--tb-cur') !== c) E.pages.style.setProperty('--tb-cur', c);
    if (under) { under.style.cursor = c; hoverOn = under; }
  } else if (under) { under.style.cursor = 'text'; hoverOn = under; }
}
function onContext(e) {
  const hb = hit(e);
  if (!hb?.ring) return;
  e.preventDefault(); e.stopPropagation();
  showMenu(hb.b, e.clientX, e.clientY);
}
function onDbl(e) {
  const hb = hit(e);
  if (!hb || !E.canEdit()) return;
  if (!hb.ring && E.body.contains(e.target)) return;   // double click in the text = select a word
  e.preventDefault(); e.stopPropagation();
  if (hb.ring) editText(hb.b);
}
// Keys while a box is selected as an object.
function onKey(e) {
  const b = selectedBox();
  if (!b) {
    // Esc while typing in a box = select the box itself
    if (e.key === 'Escape' && !e.defaultPrevented) {
      const ib = boxOf(document.activeElement);
      if (ib && E.body.contains(ib) && !document.querySelector('.menu')) { e.preventDefault(); e.stopPropagation(); blurText(); select(ib); }
    }
    return;
  }
  if (e.target.closest?.('input, textarea, select, .dlg, .tbox-in')) return;
  if (!E.canEdit()) return;
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (e.key === 'Escape') { e.preventDefault(); deselect(); E.restoreSel(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeBox(b); return; }
  if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); editText(b); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); e.stopPropagation(); duplicate(b); return; }
  if (arrows[e.key] && !e.metaKey && !e.ctrlKey) {
    e.preventDefault(); e.stopPropagation();
    const k = e.shiftKey ? 10 : 1, [dx, dy] = arrows[e.key], pb = pageBox(+b.dataset.pg || 0);
    edit(x => {
      x.dataset.x = String(r1(Math.max(0, Math.min(pb.w - x.offsetWidth, (+x.dataset.x || 0) + dx * k))));
      x.dataset.y = String(r1(Math.max(0, Math.min(pb.h - x.offsetHeight, (+x.dataset.y || 0) + dy * k))));
    }, b);
    return;
  }
  if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {   // typing = type into the box
    editText(b);
  }
}
// Backspace / Delete in the page text next to a (non-editable) box would delete the box: move the box out of the way
// first (its spot in the DOM does not change where it is shown).
function onBodyKey(e) {
  if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.defaultPrevented || e.isComposing) return;
  const s = getSelection();
  if (!s.rangeCount) return;
  const n = s.anchorNode, el = n?.nodeType === 1 ? n : n?.parentElement;
  if (!el || boxOf(el) || !E.body.contains(el)) return;
  let blk = el;
  while (blk && blk.parentNode !== E.body) blk = blk.parentNode;
  if (!blk || isBox(blk)) return;
  if (e.key === 'Backspace') { let p; while ((p = blk.previousElementSibling) && isBox(p)) blk.after(p); }
  else { let q; while ((q = blk.nextElementSibling) && isBox(q)) blk.before(q); }
}

export function bind(listen) {
  listen(E.canvas, 'pointerdown', onPointerDown, true);
  listen(E.canvas, 'contextmenu', onContext, true);
  listen(E.canvas, 'dblclick', onDbl, true);
  listen(E.canvas, 'pointermove', onHover, { passive: true });
  listen(E.body, 'keydown', onBodyKey);
  listen(window, 'keydown', onKey, true);
  cur = null;
}
// After undo / reload: forget a box that is no longer in the page.
export function reset() { cur = null; }
