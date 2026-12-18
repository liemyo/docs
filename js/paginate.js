// Pagination: pushes top-level blocks onto the next page when they would cross the bottom margin,
// then paints sheets (paper, header, footer, footnotes, watermark) behind/above the single editable body.
import { E } from './state.js';
import { h } from './ui.js';
import { paperPx, cm2px } from './docmodel.js';

const SEP_H = 14;
// --pg / --sx* = pagination & centring (flow); --mx/--my (+ --mz) = where a block or picture is SHOWN when
// several pages sit side by side (E.cols > 1). None of them is ever saved.
export const SX_PROPS = ['--pg', '--sx', '--sxl', '--sxr', '--mx', '--my', '--mz'];
const SX_SEL = '[style*="--pg"], [style*="--sx"], [style*="--mx"], [style*="--my"], [style*="--mz"]';

export function geometry() {
  const p = E.doc.page;
  const sz = paperPx(p.size);
  let PW = sz.w, PH = sz.h;
  if (p.orient === 'landscape') [PW, PH] = [PH, PW];
  const pageless = !!p.pageless && !E.printing;
  const g = {
    PW, PH, MT: cm2px(p.margins.t), MB: cm2px(p.margins.b), ML: cm2px(p.margins.l), MR: cm2px(p.margins.r),
    GAP: E.printing ? 0 : 16, HD: cm2px(p.hfDist ?? 1.27), pageless,
    base: p.orient === 'landscape' ? 'landscape' : 'portrait', dims: { portrait: [Math.min(sz.w, sz.h), Math.max(sz.w, sz.h)], landscape: [Math.max(sz.w, sz.h), Math.min(sz.w, sz.h)] },
  };
  g.pages = [{ top: 0, x: 0, w: PW, h: PH, o: g.base }];
  if (pageless) {
    const avail = Math.max(360, (E.canvas?.clientWidth || 1000) / (E.zoom || 1) - 48);
    g.PW = Math.min(avail, 1040); g.ML = g.MR = Math.min(72, g.PW * .07); g.MT = 48; g.MB = 72;
    g.pages = [{ top: 0, x: 0, w: g.PW, h: 1e7, o: g.base }];
  }
  return g;
}

function units() {
  const out = [];
  for (const el of E.body.children) {
    if (el.tagName === 'UL' || el.tagName === 'OL') { for (const li of el.children) if (li.tagName === 'LI') out.push(li); }
    else if (el.tagName === 'IMG' || el.classList.contains('tbox')) continue;
    else out.push(el);
  }
  return out;
}

const noteCache = new Map();
let measurer = null;
function noteHeights(width) {
  if (!measurer || !measurer.isConnected) { measurer = h('div', { class: 'fn-measure doc-root' }); E.pages.append(measurer); }
  measurer.style.width = width + 'px';
  const out = new Map();
  for (const [id, html] of Object.entries(E.doc.footnotes)) {
    const key = id + '|' + width + '|' + html;
    let hgt = noteCache.get(key);
    if (hgt == null) {
      measurer.innerHTML = `<div class="fn-item"><sup>0</sup><div class="fn-text">${html || '<br>'}</div></div>`;
      hgt = measurer.firstChild.offsetHeight + 2;
      noteCache.set(key, hgt);
    }
    out.set(id, hgt);
  }
  return out;
}

const hfCache = new Map();
function hfHeight(kind, width) {
  const pg = E.doc.page;
  let max = 0;
  for (const html of [pg[kind].html, pg.firstDiff ? pg[kind].first : '']) {
    if (!html) continue;
    const key = kind + width + html;
    let v = hfCache.get(key);
    if (v == null) {
      if (!measurer || !measurer.isConnected) { measurer = h('div', { class: 'fn-measure doc-root' }); E.pages.append(measurer); }
      measurer.style.width = width + 'px';
      measurer.innerHTML = `<div class="hf-in">${html}</div>`;
      v = measurer.firstChild.offsetHeight;
      hfCache.set(key, v);
    }
    max = Math.max(max, v);
  }
  return max;
}

// Section orientation: <hr class="pb sb" data-o="landscape|portrait"> starts a new page whose section
// (and every page after it, until the next section break) uses that orientation.
// Pages are stacked top-to-bottom and CENTRED on one vertical axis: body width = widest page, a narrower page
// sits x = (W - w) / 2 in, and its blocks get --sx (width taken away) split as --sxl / --sxr side margins.
export function paginateNow() {
  if (!E.doc || !E.body) return;
  const g = E.geo = geometry();
  if (!g.pageless) {
    const w = g.PW - g.ML - g.MR;
    const hh = hfHeight('header', w), fh = hfHeight('footer', w);
    if (hh) g.MT = Math.max(g.MT, g.HD + hh + 10);
    if (fh) g.MB = Math.max(g.MB, g.HD + fh + 10);
  }
  const body = E.body;
  for (const el of body.querySelectorAll(SX_SEL)) {
    for (const k of SX_PROPS) el.style.removeProperty(k);
    if (!el.getAttribute('style')) el.removeAttribute('style');
  }
  const us = units();
  // orientation of every unit, from the section breaks before it
  const orientOf = new Map();
  let o = g.base, mixed = false;
  if (!g.pageless) for (const el of us) {
    if (el.tagName === 'HR' && el.classList.contains('sb')) { o = el.dataset.o === 'landscape' ? 'landscape' : 'portrait'; if (o !== g.base) mixed = true; }
    orientOf.set(el, o);
  }
  if (mixed) {
    const W = Math.max(g.dims.portrait[0], g.dims.landscape[0]);
    g.PW = W; g.mixed = true;
    for (const el of us) {
      const sx = W - g.dims[orientOf.get(el)][0];
      if (sx > 0) {
        // own indents (inline margin-left/right) are kept and added on top of the centring offset
        const side = v => v === 'auto' ? 'auto' : v ? `calc(${sx / 2}px + ${v})` : sx / 2 + 'px';
        el.style.setProperty('--sx', sx + 'px');
        el.style.setProperty('--sxl', side(el.style.marginLeft));
        el.style.setProperty('--sxr', side(el.style.marginRight));
      }
    }
  }
  body.style.width = g.PW + 'px';
  body.style.padding = `${g.MT}px ${g.MR}px ${g.MB}px ${g.ML}px`;
  E.pages.style.width = g.PW + 'px';
  E.fnOrder = [...body.querySelectorAll('sup.fn')].map(s => s.dataset.fn);
  const pageOf = new Map();
  if (g.pageless) {
    body.style.minHeight = '';
    E.pageCount = 1; E.pageOf = pageOf; E.pageNotes = [E.fnOrder.slice()];
    layoutGrid(g);
    layoutFloats();
    renderSheets();
    return;
  }
  const pages = g.pages = [];
  let cur = g.base;
  const addPage = () => { const l = pages[pages.length - 1], [w, hh] = g.dims[cur]; pages.push({ top: l ? l.top + l.h + g.GAP : 0, x: Math.max(0, (g.PW - w) / 2), w, h: hh, o: cur }); };
  addPage();
  const idxAt = y => {   // page index for y, growing the page list in the current section as needed
    while (y >= pages[pages.length - 1].top + pages[pages.length - 1].h + g.GAP) addPage();
    let i = pages.length - 1;
    while (i > 0 && pages[i].top > y) i--;
    return i;
  };
  const cTop = p => pages[p].top + g.MT;
  const cBot = p => pages[p].top + pages[p].h - g.MB;
  const nh = E.fnOrder.length ? noteHeights(g.PW - g.ML - g.MR) : new Map();
  const notes = [[]];
  let p = 0, reserve = 0, force = false;
  const shift = (el, target) => {
    for (let k = 0; k < 3; k++) {
      const d = target - el.offsetTop;
      if (Math.abs(d) < .5) break;
      const c = parseFloat(el.style.getPropertyValue('--pg')) || 0;
      el.style.setProperty('--pg', (c + d) + 'px');
    }
  };
  const newPage = q => { while (pages.length <= q) addPage(); p = q; reserve = 0; notes[p] ||= []; };

  for (const el of us) {
    if (el.tagName === 'HR' && el.classList.contains('pb')) {
      pageOf.set(el, p); force = true;
      if (el.classList.contains('sb')) { cur = orientOf.get(el) || g.base; pages.length = p + 1; }
      continue;
    }
    let top = el.offsetTop;
    const hgt = el.offsetHeight;
    const sp = idxAt(top);
    if (sp > p) newPage(sp);
    const fns = el.querySelector ? [...el.querySelectorAll('sup.fn')].map(s => s.dataset.fn) : [];
    const fnH = (pg) => fns.length ? fns.reduce((a, id) => a + (nh.get(id) || 0), 0) + (notes[pg]?.length ? 0 : SEP_H) : 0;
    if (force || (top + hgt > cBot(p) - reserve - fnH(p) && top > cTop(p) + 1)) newPage(p + 1);
    force = false;
    if (top < cTop(p)) { shift(el, cTop(p)); top = el.offsetTop; }
    pageOf.set(el, p);
    if (fns.length) { reserve += fnH(p); notes[p].push(...fns); }
    const endP = idxAt(top + hgt - 1);
    if (endP > p) newPage(endP);
  }
  if (force) newPage(p + 1);
  pages.length = p + 1;
  E.pageCount = p + 1;
  E.pageOf = pageOf;
  E.pageNotes = notes;
  const last = pages[pages.length - 1];
  body.style.minHeight = (last.top + last.h) + 'px';
  layoutGrid(g);
  if (g.cols > 1) {
    // side-by-side pages: every block is shown on its page's spot in the grid (translate only — the text still
    // flows in one column, so typing, offsets and pagination stay exactly as in the normal view)
    for (const [el, p] of pageOf) {
      const P = pages[p], dx = P.vx - P.x, dy = P.vy - P.top;
      if (dx || dy) { el.style.setProperty('--mx', dx + 'px'); el.style.setProperty('--my', dy + 'px'); }
    }
  }
  E.pages.classList.toggle('multi', g.cols > 1);
  layoutFloats();
  renderSheets();
}

// Where every page is shown: one column (vx = x, vy = top) or E.cols pages per row, left to right.
function layoutGrid(g) {
  const pages = g.pages, n = pages.length;
  const cols = g.pageless || E.printing ? 1 : Math.max(1, Math.min(+E.cols || 1, n));
  g.cols = cols;
  if (cols === 1) {
    for (const p of pages) { p.vx = p.x; p.vy = p.top; }
    g.GW = g.PW; g.GH = pages[n - 1].top + pages[n - 1].h;
    E.pages?.classList.remove('multi');
    return;
  }
  const GX = g.GX = 28, GY = 28;
  let y = 0;
  for (let r = 0; r * cols < n; r++) {
    const row = pages.slice(r * cols, r * cols + cols), hh = Math.max(...row.map(p => p.h));
    row.forEach((p, c) => { p.vx = c * (g.PW + GX) + p.x; p.vy = y; });
    y += hh + GY;
  }
  g.GW = cols * g.PW + (cols - 1) * GX;
  g.GH = y - GY;
}

// Floating images (data-wrap behind/front) sit at a fixed spot on a page: data-pg, data-x, data-y (px from the page's
// top-left corner). Rotation / flip (data-rot, data-flip) apply to every image.
export function imgStyle(img) {
  const rot = +img.dataset.rot || 0, f = img.dataset.flip || '';
  img.style.rotate = rot ? rot + 'deg' : '';
  img.style.scale = f === 'h' ? '-1 1' : f === 'v' ? '1 -1' : f === 'hv' ? '-1 -1' : '';
  const fl = img.dataset.wrap === 'behind' || img.dataset.wrap === 'front';
  if (!fl) { img.style.left = img.style.top = img.style.zIndex = ''; }
  else {
    const g = E.geo, pages = g.pages, pg = Math.max(0, Math.min(pages.length - 1, +img.dataset.pg || 0)), P = pages[pg];
    let L = (P.x || 0) + (+img.dataset.x || 0), T = P.top + (+img.dataset.y || 0);
    img.style.removeProperty('--mx'); img.style.removeProperty('--my');
    if (g.cols > 1) {
      // the picture's anchor block may be shifted to its own grid spot (a transform = the picture's containing
      // block): place it relative to that block, then shift it by what its page needs beyond the block's shift
      let tx = P.vx - P.x, ty = P.vy - P.top;
      const cb = cbOf(img);
      if (cb) {
        let ox = cb.clientLeft, oy = cb.clientTop;
        for (let e = cb; e && e !== E.body; e = e.offsetParent) { ox += e.offsetLeft; oy += e.offsetTop; }
        L -= ox; T -= oy;
        tx -= parseFloat(cb.style.getPropertyValue('--mx')) || 0; ty -= parseFloat(cb.style.getPropertyValue('--my')) || 0;
      }
      if (tx || ty) { img.style.setProperty('--mx', tx + 'px'); img.style.setProperty('--my', ty + 'px'); }
    }
    img.style.left = L + 'px';
    img.style.top = T + 'px';
    const z = Math.max(-999, Math.min(999, +img.dataset.z || 0));
    img.style.zIndex = img.dataset.wrap === 'behind' ? String(-1000 + z) : String(1000 + z);
  }
  if (!img.getAttribute('style')) img.removeAttribute('style');
}
// Nearest block between the picture and the body that is shifted in the side-by-side view (or null).
function cbOf(img) {
  for (let e = img.parentElement; e && e !== E.body; e = e.parentElement) if (e.style.getPropertyValue('--mx') || e.style.getPropertyValue('--my')) return e;
  return null;
}
function layoutFloats() {
  if (E.geo?.cols > 1) {
    // a picture in front of the text inside a shifted block must stay above the blocks that follow it
    for (const img of E.body.querySelectorAll('img[data-wrap="front"]')) { const cb = cbOf(img); if (cb) cb.style.setProperty('--mz', '5'); }
  }
  for (const img of E.body.querySelectorAll('img[data-wrap], img[data-rot], img[data-flip]')) imgStyle(img);
  for (const b of E.body.querySelectorAll('.tbox')) tboxStyle(b);
}
// Text boxes (textbox.js) are top-level children of the body, never shifted with the flow: placed straight on the
// spot where their page is SHOWN (one column or the page grid).
export function tboxStyle(b) {
  const g = E.geo;
  if (!g?.pages?.length) return;
  const pg = Math.max(0, Math.min(g.pages.length - 1, +b.dataset.pg || 0)), P = g.pages[pg];
  b.style.left = ((P.vx ?? P.x ?? 0) + (+b.dataset.x || 0)) + 'px';
  b.style.top = ((P.vy ?? P.top) + (+b.dataset.y || 0)) + 'px';
  b.style.width = Math.max(20, +b.dataset.w || 240) + 'px';
  b.style.minHeight = Math.max(16, +b.dataset.h || 40) + 'px';
  const z = Math.max(-999, Math.min(999, +b.dataset.z || 0));
  b.style.zIndex = b.dataset.wrap === 'behind' ? String(-1000 + z) : String(1000 + z);
}
export const pageTop = i => E.geo?.pages?.[Math.max(0, Math.min((E.geo.pages.length || 1) - 1, i))]?.top || 0;
export const pageBox = i => { const ps = E.geo?.pages || [{ top: 0, w: 800, h: 1100 }]; return ps[Math.max(0, Math.min(ps.length - 1, i))]; };

function fieldValue(f, i) {
  if (f === 'page') return String(i + 1);
  if (f === 'pages') return String(E.pageCount);
  if (f === 'title') return E.doc.title || '';
  if (f === 'date') return new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  return '';
}
export function fillFields(el, i) { el.querySelectorAll('.fld').forEach(x => { x.textContent = fieldValue(x.dataset.f, i); x.contentEditable = 'false'; }); }

export function hfHtml(kind, i) {
  const pg = E.doc.page, src = pg[kind];
  return pg.firstDiff && i === 0 ? (src.first || '') : (src.html || '');
}

let lastSig = '';
export function renderSheets(force = false) {
  const g = E.geo, d = E.doc, pg = d.page;
  const n = g.pageless ? 1 : E.pageCount;
  const P = i => g.pages[i] || g.pages[g.pages.length - 1];
  const last = P(n - 1);
  const totalH = g.pageless ? Math.max(E.body.offsetHeight, (E.canvas.clientHeight / E.zoom) - 120) : g.cols > 1 ? g.GH : last.top + last.h;
  E.pages.style.height = totalH + 'px';
  if (g.cols > 1) E.pages.style.width = g.GW + 'px';
  const editing = E.hfEditing;
  const sig = JSON.stringify([n, g, g.pages, pg.header, pg.footer, pg.firstDiff, pg.color, pg.wm, pg.border, d.title, E.pageNotes, d.footnotes, E.fnOrder, editing?.page, editing?.kind]);
  if (sig === lastSig && !force && E.bg.childElementCount === n) { E.layout?.(); return; }
  lastSig = sig;

  // Paper layer
  const bg = E.bg;
  while (bg.childElementCount > n) bg.lastChild.remove();
  while (bg.childElementCount < n) bg.append(h('div', { class: 'sheet' }));
  [...bg.children].forEach((s, i) => {
    s.style.top = (P(i).vy ?? P(i).top) + 'px';
    s.style.left = (P(i).vx ?? P(i).x ?? 0) + 'px';
    s.style.width = (g.pageless ? g.PW : P(i).w) + 'px';
    s.style.height = (g.pageless ? totalH : P(i).h) + 'px';
    s.dataset.o = P(i).o;
    s.style.background = pg.color || '#fff';
    s.replaceChildren();
    if (pg.wm && !g.pageless && pg.wm.layer === 'back') s.append(watermark(pg.wm, P(i)));
    if (pg.border && !g.pageless) {
      const b = pg.border, o = b.offset ?? 24;
      s.append(h('div', { class: 'pborder', style: { inset: o + 'px', border: `${b.w || 1}px ${b.style || 'solid'} ${b.color || '#000'}` } }));
    }
  });

  // Foreground layer: header, footer, footnotes
  const fg = E.fg;
  const keep = editing?.el?.isConnected ? editing.el.closest('.pfg') : null;
  const activeNote = document.activeElement?.closest?.('.fn-text') ? document.activeElement : null;
  [...fg.children].forEach(c => { if (c !== keep && !(activeNote && c.contains(activeNote))) c.remove(); });
  for (let i = 0; i < n; i++) {
    const existing = [...fg.children].find(c => +c.dataset.p === i);
    if (existing && existing.dataset.w == P(i).w) { existing.style.top = (P(i).vy ?? P(i).top) + 'px'; existing.style.left = (P(i).vx ?? P(i).x ?? 0) + 'px'; positionNotes(existing, i); continue; }
    existing?.remove();
    const pf = h('div', { class: 'pfg', dataset: { p: i, w: P(i).w }, style: { position: 'absolute', left: (P(i).vx ?? P(i).x ?? 0) + 'px', top: (P(i).vy ?? P(i).top) + 'px', width: (g.pageless ? g.PW : P(i).w) + 'px', height: (g.pageless ? totalH : P(i).h) + 'px' } });
    if (!g.pageless) {
      const hdr = h('div', { class: 'hf hdr', dataset: { kind: 'header', p: i }, style: { height: g.MT + 'px', padding: `${g.HD}px ${g.MR}px 0 ${g.ML}px` } }, h('div', { class: 'hf-in doc-root', html: hfHtml('header', i) }));
      const ftr = h('div', { class: 'hf ftr', dataset: { kind: 'footer', p: i }, style: { height: g.MB + 'px', padding: `0 ${g.MR}px ${g.HD}px ${g.ML}px` } }, h('div', { class: 'hf-in doc-root', html: hfHtml('footer', i) }));
      fillFields(hdr, i); fillFields(ftr, i);
      pf.append(hdr, ftr);
    }
    positionNotes(pf, i);
    fg.append(pf);
  }
  [...fg.children].sort((a, b) => a.dataset.p - b.dataset.p).forEach(c => fg.append(c));
  // Watermark on top of everything on the page (text, pictures, header/footer) unless it is set behind the text.
  const front = pg.wm && !g.pageless && pg.wm.layer !== 'back';
  for (const pf of fg.children) {
    pf.querySelector(':scope > .wm')?.remove();
    if (front) pf.append(watermark(pg.wm, P(+pf.dataset.p)));
  }
  E.layout?.();
}

function positionNotes(pf, i) {
  const g = E.geo;
  const ids = E.pageNotes[i] || [];
  let box = pf.querySelector('.fnotes');
  const sig = ids.map(id => id + ':' + E.fnOrder.indexOf(id)).join(',');
  if (!ids.length) { box?.remove(); return; }
  if (box && box.dataset.sig === sig) { box.style.bottom = (g.pageless ? 24 : g.MB) + 'px'; return; }
  if (box && box.contains(document.activeElement)) return;
  box?.remove();
  box = h('div', { class: 'fnotes doc-root', dataset: { sig }, style: { left: g.ML + 'px', right: g.MR + 'px', bottom: (g.pageless ? 24 : g.MB) + 'px' } }, h('div', { class: 'sep' }));
  for (const id of ids) {
    const num = E.fnOrder.indexOf(id) + 1;
    const txt = h('div', { class: 'fn-text', contenteditable: E.mode === 'view' ? 'false' : 'true', dataset: { fn: id }, html: E.doc.footnotes[id] || '' });
    box.append(h('div', { class: 'fn-item' }, h('sup', null, String(num)), txt));
  }
  if (g.pageless) { box.style.position = 'relative'; }
  pf.append(box);
}

/* ---------- Watermark ----------
   wm = { type: 'text'|'image', text, sub, size (pt), color, opacity, angle (deg), layout: 'single'|'tile'|'lines',
          style: 'plain'|'outline'|'box'|'double'|'round'|'pill'|'ribbon', ink, font, bold, pos, gap (%), layer: 'front'|'back',
          asset, scale (% of page width) }  — old docs: diag (bool) instead of angle. */
export const WM_FONTS = [['Arial, Helvetica, sans-serif', 'Arial'], ['"Arial Black", "Arial Bold", Arial, sans-serif', 'Arial Black'], ['Impact, "Arial Black", sans-serif', 'Impact'],
  ['"Times New Roman", Times, serif', 'Times New Roman'], ['Georgia, serif', 'Georgia'], ['"Courier New", Courier, monospace', 'Courier (mesin ketik)'], ['Verdana, sans-serif', 'Verdana']];
export const wmAngle = wm => wm.angle ?? (wm.diag === false ? 0 : -45);
const WM_POS = { center: [50, 50], top: [50, 15], bottom: [50, 85], tl: [24, 13], tr: [76, 13], bl: [24, 87], br: [76, 87] };
let inkDone = false;
function ensureInk() {
  if (inkDone && document.getElementById('wm-ink')) return;
  inkDone = true;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  svg.innerHTML = '<filter id="wm-ink" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">'
    + '<feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="3" result="w"/>'
    + '<feDisplacementMap in="SourceGraphic" in2="w" scale="4" xChannelSelector="R" yChannelSelector="G" result="d"/>'
    + '<feTurbulence type="fractalNoise" baseFrequency="0.32" numOctaves="3" seed="11" result="n"/>'
    + '<feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -11 0 0 0 7" result="m"/>'
    + '<feComposite in="d" in2="m" operator="in"/></filter>';
  document.body.append(svg);
}
const setSt = (el, o) => { for (const [k, v] of Object.entries(o)) { if (k.startsWith('--')) el.style.setProperty(k, v); else el.style[k] = v; } };
function wmItem(wm, extra) {
  const st = wm.style || 'plain';
  const el = h('div', { class: 'wm-it s-' + st + (extra ? ' ' + extra : '') });
  el.append(h('span', { class: 'wm-t' }, wm.text || ''));
  if (wm.sub && st !== 'plain' && st !== 'outline') el.append(h('span', { class: 'wm-sub' }, wm.sub));
  return el;
}
export function watermark(wm, page = {}) {
  const W = page.w || E.geo?.PW || 794, H = page.h || E.geo?.PH || 1123;
  const box = h('div', { class: 'wm' + (wm.layer === 'back' ? ' wm-back' : ' wm-front') });
  const a = wmAngle(wm), layout = wm.layout || 'single';
  box.style.opacity = wm.opacity ?? .3;
  const img = wm.type === 'image' && wm.asset;
  if (!img && !wm.text) return box;
  if (wm.ink) { ensureInk(); box.classList.add('ink'); }
  const css = { '--wc': wm.color || '#9aa0a6', fontSize: (wm.size || 72) + 'pt', fontFamily: wm.font || 'Arial, Helvetica, sans-serif', fontWeight: wm.bold === false ? '400' : '700' };
  const mk = () => img ? h('img', { class: 'wm-im', src: E.assetURL(wm.asset), alt: '', draggable: 'false', style: { width: Math.round(W * (wm.scale || 60) / 100) + 'px' } }) : wmItem(wm);
  if (layout === 'single') {
    const [x, y] = WM_POS[wm.pos] || WM_POS.center;
    const it = mk();
    setSt(it, { ...(img ? {} : css), position: 'absolute', left: x + '%', top: y + '%', transform: `translate(-50%, -50%) rotate(${a}deg)` });
    if (!img && wm.style === 'ribbon') it.style.width = Math.ceil(Math.hypot(W, H) * 1.1) + 'px';
    box.append(it);
    return box;
  }
  // Repeated: rows inside a rotated square big enough to cover the page at any angle.
  const D = Math.ceil(Math.hypot(W, H) * 1.08);
  const rep = h('div', { class: 'wm-rep ' + layout, style: { width: D + 'px', height: D + 'px', transform: `translate(-50%, -50%) rotate(${a}deg)`, ...(img ? {} : css) } });
  const fs = (wm.size || 72) * 96 / 72, k = (wm.gap ?? 100) / 100;
  let itW, itH;
  if (img) { itW = W * (wm.scale || 60) / 100; itH = itW * .6; }
  else {
    const boxy = /box|double|round|pill/.test(wm.style || '');
    itW = Math.max(1, (wm.text || '').length) * fs * .62 + (boxy ? fs * .9 : 0); itH = fs * (wm.sub && boxy ? 1.75 : 1.2) + (boxy ? fs * .3 : 0);
    if (wm.style === 'round') itW = itH = Math.max(itW, itH) + fs * .6;
  }
  const gx = layout === 'lines' ? fs * .5 * k : Math.max(24, itW * .5 * k), gy = Math.max(layout === 'lines' ? 6 : 24, (layout === 'lines' ? itH * .45 : itH * 1.1) * k);
  const rows = Math.ceil(D / (itH + gy)) + 1, cols = Math.ceil(D / (itW + gx)) + 2;
  rep.style.rowGap = gy + 'px';
  for (let r = 0; r < rows; r++) {
    const row = h('div', { class: 'wm-row', style: { columnGap: gx + 'px', marginLeft: (r % 2 ? -(itW + gx) / 2 : 0) - (itW + gx) / 2 + 'px' } });
    for (let c = 0; c < cols; c++) { if (layout === 'lines' && !img && c) row.append(h('span', { class: 'wm-dot' }, '•')); row.append(mk()); }
    rep.append(row);
  }
  box.append(rep);
  return box;
}

// Page index (0-based) for a y coordinate in page space.
export function pageAtY(y) {
  const g = E.geo;
  if (!g || g.pageless || !g.pages?.length) return 0;
  let i = g.pages.length - 1;
  while (i > 0 && g.pages[i].top > y) i--;
  return i;
}
export function caretPage() {
  const s = getSelection();
  if (!s.rangeCount || !E.body.contains(s.anchorNode)) return null;
  const r = s.getRangeAt(0);
  let rect = r.getClientRects()[0] || (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).getBoundingClientRect();
  return clientToPage(rect.left, rect.top).pg;
}
// Where a page is shown (E.pages space, unscaled).
export const pageVis = i => { const p = pageBox(i); return { x: p.vx ?? p.x ?? 0, y: p.vy ?? p.top, w: p.w, h: p.h }; };
// A point as SHOWN (E.pages space, unscaled) → {pg, x, y} with x/y from that page's top-left corner.
// One column: the page whose band holds y. Side by side: the nearest page box.
export function fromVis(X, Y) {
  const g = E.geo;
  if (!g?.pages?.length) return { pg: 0, x: X, y: Y };
  if (!(g.cols > 1)) { const pg = pageAtY(Y), b = pageBox(pg); return { pg, x: X - (b.x || 0), y: Y - b.top }; }
  let best = 0, bd = Infinity;
  g.pages.forEach((p, i) => {
    const dx = X < p.vx ? p.vx - X : X > p.vx + p.w ? X - p.vx - p.w : 0, dy = Y < p.vy ? p.vy - Y : Y > p.vy + p.h ? Y - p.vy - p.h : 0;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  });
  const p = g.pages[best];
  return { pg: best, x: X - p.vx, y: Y - p.vy };
}
export function clientToPage(cx, cy) {
  const pr = E.pages.getBoundingClientRect(), z = E.zoom || 1;
  return fromVis((cx - pr.left) / z, (cy - pr.top) / z);
}
// Shift (shown − flow) of the page holding flow position y.
export function visShift(pg) { const p = pageBox(pg); return { dx: (p.vx ?? p.x ?? 0) - (p.x || 0), dy: (p.vy ?? p.top) - p.top }; }
