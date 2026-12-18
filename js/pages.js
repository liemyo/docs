// Page thumbnails (left panel): a live preview of every page, click to jump, drag (or the page menu) to move,
// duplicate, insert or delete pages like a PDF editor. Page numbers always follow the position: page 1 is the
// first page, whatever was moved there (headers/footers, TOC and footnote numbers are recomputed after the move).
import { E } from './state.js';
import { h, icon, toast, openMenu, ask, uid } from './ui.js';
import { pageAtY, pageTop } from './paginate.js';

const FLOAT = 'img[data-wrap="behind"], img[data-wrap="front"], .tbox';
const TW = 136, TH = 184;
let st = null;

const scaleOf = p => Math.min(TW / p.w, TH / p.h);
const hdrH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 0;
const editable = () => E.canEdit?.() && !E.geo?.pageless;

/* ---------------- Panel ---------------- */
export function renderPages(head) {
  st?.obs?.disconnect();
  const list = h('div', { class: 'pg-list', role: 'listbox', 'aria-label': 'Halaman', 'aria-multiselectable': 'true', tabindex: '0' });
  const box = h('div', { class: 'side-b pg-scroll' }, list);
  const hint = h('div', { class: 'pg-hint' });
  E.left.replaceChildren(head, hint, box);
  st = { box, list, hint, items: [], vis: new Set(), sel: new Set(), anchor: null, drag: null, cur: -1, gen: 0 };
  st.obs = new IntersectionObserver(ents => {
    for (const en of ents) {
      const i = +en.target.dataset.i;
      if (en.isIntersecting) { st.vis.add(i); if (!en.target._done) draw(i); } else st.vis.delete(i);
    }
  }, { root: box, rootMargin: '400px 0px' });
  list.addEventListener('pointerdown', onDown);
  list.addEventListener('mousedown', e => { if (e.target.closest('.pg-it')) e.preventDefault(); });   // no text selection while dragging
  list.addEventListener('contextmenu', onContext);
  list.addEventListener('keydown', onKey);
  list.addEventListener('dblclick', e => { const it = e.target.closest('.pg-it'); if (it) goto(+it.dataset.i, true); });
  box.addEventListener('touchmove', e => { if (st?.drag?.on) e.preventDefault(); }, { passive: false });
  refreshPages(true);
}
export const pagesOpen = () => !!(st && E.left?.contains(st.list));

let soonT = 0;
export function refreshPagesSoon() {
  if (!pagesOpen() || st.drag?.on) return;
  clearTimeout(soonT);
  soonT = setTimeout(() => refreshPages(), 380);
}

export function refreshPages() {
  if (!pagesOpen() || !E.geo) return;
  const g = E.geo;
  if (g.pageless) {
    st.list.replaceChildren(h('div', { class: 'ol-empty' }, 'Dokumen memakai tata letak tanpa halaman. ',
      h('button', { class: 'btn-text', onclick: () => E.togglePageless(false) }, 'Tampilkan halaman')));
    st.items = []; st.hint.textContent = '';
    return;
  }
  const n = E.pageCount;
  while (st.items.length > n) { const it = st.items.pop(); st.obs.unobserve(it); it.remove(); st.vis.delete(st.items.length); }
  while (st.items.length < n) {
    const i = st.items.length;
    const it = h('div', { class: 'pg-it', role: 'option', dataset: { i } },
      h('div', { class: 'pg-paper' }),
      h('div', { class: 'pg-num' }, String(i + 1)),
      h('button', { class: 'ib sm pg-more', 'aria-label': 'Menu halaman', tabindex: '-1' }, icon('more_vert')));
    st.items.push(it); st.list.append(it); st.obs.observe(it);
  }
  for (const i of [...st.sel]) if (i >= n) st.sel.delete(i);
  st.items.forEach((it, i) => {
    const p = g.pages[i] || g.pages[g.pages.length - 1], s = scaleOf(p);
    const paper = it.firstChild;
    paper.style.width = Math.round(p.w * s) + 'px';
    paper.style.height = Math.round(p.h * s) + 'px';
    it.lastChild.previousSibling.textContent = String(i + 1);
    it.setAttribute('aria-label', 'Halaman ' + (i + 1));
    it._done = false;
  });
  for (const i of st.vis) if (i < n) draw(i);
  markSel();
  markCurrentPage();
  st.hint.textContent = E.canEdit?.() ? 'Seret halaman untuk memindahkan. Nomor halaman tetap urut.' : '';
}

// Paints page i: a scaled copy of its paper, the blocks shown on it, its floating pictures and its header/footer.
function draw(i) {
  const it = st.items[i], g = E.geo;
  if (!it || !g?.pages?.[i]) return;
  it._done = true;
  const p = g.pages[i], s = scaleOf(p);
  const stage = h('div', { class: 'pg-stage', inert: '', style: { width: p.w + 'px', height: p.h + 'px', transform: `scale(${s})` } });
  const sheet = E.bg.children[i]?.cloneNode(true);
  if (sheet) { sheet.style.top = '0'; sheet.style.left = '0'; sheet.style.boxShadow = 'none'; stage.append(sheet); }
  stage.append(pageBody(i, p));
  const pf = [...E.fg.children].find(c => +c.dataset.p === i);
  if (pf) {
    const c = pf.cloneNode(true);
    c.style.top = '0'; c.style.left = '0';
    c.querySelectorAll('[contenteditable]').forEach(x => x.removeAttribute('contenteditable'));
    c.querySelectorAll('.editing').forEach(x => x.classList.remove('editing'));
    stage.append(h('div', { class: 'sheets-fg' }, c));
  }
  it.firstChild.replaceChildren(stage);
}

// y of an element's border box in the page stack (unscaled, flow — also when pages are shown side by side)
const relY = el => { let y = 0; for (let e = el; e && e !== E.body; e = e.offsetParent) y += e.offsetTop; return y; };
function span(c) {
  const po = E.pageOf;
  let a, z;
  if (c.tagName === 'UL' || c.tagName === 'OL') {
    const lis = [...c.children].filter(x => x.tagName === 'LI');
    if (!lis.length) return null;
    a = po.get(lis[0]); const last = lis[lis.length - 1];
    z = pageAtY(relY(last) + Math.max(1, last.offsetHeight) - 1);
    for (const li of lis) { const q = po.get(li); if (q != null) z = Math.max(z, q); }
  } else {
    a = po.get(c);
    z = pageAtY(relY(c) + Math.max(1, c.offsetHeight) - 1);
  }
  if (a == null) a = pageAtY(relY(c));
  return [a, Math.max(a, z)];
}

function pageBody(i, p) {
  const g = E.geo;
  const b = E.body.cloneNode(false);
  for (const a of ['contenteditable', 'role', 'aria-multiline', 'aria-label', 'spellcheck', 'id']) b.removeAttribute(a);
  b.style.position = 'absolute'; b.style.left = -(p.x || 0) + 'px'; b.style.top = -p.top + 'px'; b.style.minHeight = '';
  let first = null;
  for (const c of E.body.children) {
    if (c.matches(FLOAT)) continue;
    const r = span(c);
    if (!r) continue;
    if (r[1] < i) continue;
    if (r[0] > i) break;
    if (!first) {
      first = c;
      const mt = parseFloat(getComputedStyle(c).marginTop) || 0;
      b.append(h('div', { style: { height: Math.max(0, c.offsetTop - g.MT - mt) + 'px' } }));
    }
    b.append(c.cloneNode(true));
  }
  b.querySelectorAll(FLOAT).forEach(x => x.remove());
  const n = E.pageCount;
  for (const img of E.body.querySelectorAll(FLOAT)) if (Math.max(0, Math.min(n - 1, +img.dataset.pg || 0)) === i) {
    const c = img.cloneNode(true);   // where the picture sits on its page (its shown spot may be shifted in the page grid)
    c.style.left = ((p.x || 0) + (+img.dataset.x || 0)) + 'px'; c.style.top = (p.top + (+img.dataset.y || 0)) + 'px';
    c.style.removeProperty('--mx'); c.style.removeProperty('--my');
    b.append(c);
  }
  b.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
  b.querySelectorAll('[contenteditable]').forEach(x => x.removeAttribute('contenteditable'));
  b.querySelectorAll('img.sel').forEach(x => x.classList.remove('sel'));
  return b;
}

/* ---------------- Current page / selection ---------------- */
export function markCurrentPage() {
  if (!pagesOpen() || !st.items.length) return;
  const cur = Math.min(st.items.length - 1, E.scrollPage?.() ?? 0);
  if (cur === st.cur && st.items[cur]?.classList.contains('cur')) return;
  st.cur = cur;
  st.items.forEach((it, i) => it.classList.toggle('cur', i === cur));
  if (!st.drag && !st.box.matches(':hover')) {
    const it = st.items[cur], br = st.box.getBoundingClientRect(), r = it.getBoundingClientRect();
    if (r.top < br.top || r.bottom > br.bottom) st.box.scrollBy({ top: r.top - br.top - (br.height - r.height) / 2 });
  }
}
function markSel() { st.items.forEach((it, i) => { it.classList.toggle('sel', st.sel.has(i)); it.setAttribute('aria-selected', st.sel.has(i) ? 'true' : 'false'); }); }
function setSel(list, anchor) { st.sel = new Set(list); if (anchor != null) st.anchor = anchor; markSel(); }

function goto(i, caret) {
  const g = E.geo;
  if (!g?.pages?.[i]) return;
  E.scrollToPage(i, true);
  if (caret) { const g2 = E.geo; E.clickSpot = { pg: i, x: g2.ML, y: g2.MT, live: true }; }   // a paste now goes to this page
  if (caret && E.canEdit()) {
    const el = [...E.body.children].find(c => !c.matches(FLOAT) && span(c)?.[0] === i);
    const t = el?.tagName === 'UL' || el?.tagName === 'OL' ? el.querySelector('li') : el;
    if (t) { E.body.focus({ preventScroll: true }); const r = document.createRange(); r.setStart(t, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }
}

/* ---------------- Pointer: click, multi-select, drag ---------------- */
function onDown(e) {
  const it = e.target.closest('.pg-it');
  if (!it || (e.button !== 0 && e.pointerType === 'mouse')) return;
  const i = +it.dataset.i;
  if (e.target.closest('.pg-more')) { e.preventDefault(); e.stopPropagation(); if (!st.sel.has(i)) setSel([i], i); const r = e.target.closest('.pg-more').getBoundingClientRect(); pageMenu(r.left, r.bottom + 4); return; }
  st.list.focus({ preventScroll: true });
  const mod = e.metaKey || e.ctrlKey;
  if (e.shiftKey && st.anchor != null) {
    const a = Math.min(st.anchor, i), b = Math.max(st.anchor, i);
    setSel(Array.from({ length: b - a + 1 }, (_, k) => a + k));
    return;
  }
  if (mod) { const s = new Set(st.sel); s.has(i) ? s.delete(i) : s.add(i); setSel(s, i); return; }
  const wasSel = st.sel.has(i) && st.sel.size > 1;
  if (!wasSel) setSel([i], i);
  const d = st.drag = { i, x: e.clientX, y: e.clientY, id: e.pointerId, on: false, touch: e.pointerType !== 'mouse', wasSel, t: 0 };
  if (d.touch) d.t = setTimeout(() => { if (st.drag === d) startDrag(d, e.clientX, e.clientY); }, 380);
  const move = ev => {
    if (ev.pointerId !== d.id) return;
    d.lx = ev.clientX; d.ly = ev.clientY;
    if (!d.on) {
      const far = Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 6;
      if (far && d.touch) { clearTimeout(d.t); cleanup(); st.drag = null; }     // touch: it was a scroll
      else if (far && editable()) startDrag(d, ev.clientX, ev.clientY);
      return;
    }
    ev.preventDefault();
    dragMove(d, ev.clientX, ev.clientY);
  };
  const up = ev => {
    if (ev.pointerId !== d.id) return;
    clearTimeout(d.t);
    cleanup();
    if (d.on) { endDrag(d, ev.type === 'pointerup'); return; }
    st.drag = null;
    if (ev.type !== 'pointerup') return;
    if (d.wasSel) setSel([i], i);
    goto(i, false);
  };
  const key = ev => { if (ev.key === 'Escape' && d.on) { ev.preventDefault(); ev.stopPropagation(); cleanup(); endDrag(d, false); } };
  const cleanup = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('keydown', key, true); };
  addEventListener('pointermove', move, { passive: false });
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  addEventListener('keydown', key, true);
}

function startDrag(d, x, y) {
  if (!editable()) return;
  const m = model();
  let sel = [...st.sel].sort((a, b) => a - b);
  if (!sel.includes(d.i)) sel = [d.i];
  sel = expand(m, sel);
  setSel(sel);
  d.on = true; d.sel = sel; d.m = m;
  const src = st.items[d.i].firstChild;
  const ghost = d.ghost = h('div', { class: 'pg-ghost' }, src.cloneNode(true), sel.length > 1 ? h('span', { class: 'pg-badge' }, String(sel.length)) : null);
  document.body.append(ghost);
  d.ox = Math.min(60, src.offsetWidth / 2); d.oy = 30;
  d.line = h('div', { class: 'pg-drop' });
  st.list.append(d.line);
  st.list.classList.add('dragging');
  sel.forEach(i => st.items[i]?.classList.add('moving'));
  try { navigator.vibrate?.(12); } catch { }
  d.raf = requestAnimationFrame(function tick() {
    if (!d.on) return;
    const br = st.box.getBoundingClientRect(), zone = 48;
    const v = d.ly < br.top + zone ? -(br.top + zone - d.ly) : d.ly > br.bottom - zone ? d.ly - (br.bottom - zone) : 0;
    if (v) { st.box.scrollTop += Math.max(-24, Math.min(24, v / 2.5)); dragMove(d, d.lx, d.ly); }
    d.raf = requestAnimationFrame(tick);
  });
  d.lx = x; d.ly = y;
  dragMove(d, x, y);
}

function dragMove(d, x, y) {
  d.ghost.style.transform = `translate(${x - d.ox}px, ${y - d.oy}px)`;
  // drop slot = number of pages before the pointer (one column: by height; grid on phones: by row, then by x)
  const rs = st.items.map(it => it.firstChild.getBoundingClientRect());
  const grid = rs.length > 1 && Math.abs(rs[0].left - rs[1].left) > 4;
  let k = 0;
  for (const r of rs) {
    const before = grid ? (y > r.bottom + 7 || (y >= r.top - 7 && x > r.left + r.width / 2)) : y > r.top + r.height / 2;
    if (before) k++; else break;
  }
  // never inside a group of pages that belong together (a table that runs over several pages)
  while (k > 0 && k < st.items.length && d.m.cont[k]) k--;
  d.k = k;
  const lr = st.list.getBoundingClientRect();
  const end = k >= rs.length, r = rs[Math.min(k, rs.length - 1)];
  d.line.classList.toggle('v', grid);
  if (grid) Object.assign(d.line.style, { left: ((end ? r.right + 8 : r.left - 10) - lr.left) + 'px', top: (r.top - lr.top) + 'px', height: r.height + 'px', right: 'auto' });
  else Object.assign(d.line.style, { top: ((end ? r.bottom + 4 : r.top - 7) - lr.top) + 'px', left: '', height: '', right: '' });
  d.line.classList.toggle('noop', isNoop(d.sel, k));
}
const isNoop = (sel, k) => { const a = sel[0], b = sel[sel.length - 1]; return sel.length === b - a + 1 && k >= a && k <= b + 1; };

function endDrag(d, drop) {
  d.on = false;
  cancelAnimationFrame(d.raf);
  d.ghost.remove(); d.line.remove();
  st.list.classList.remove('dragging');
  st.items.forEach(it => it.classList.remove('moving'));
  st.drag = null;
  if (drop && d.k != null && !isNoop(d.sel, d.k)) movePages(d.sel, d.k, d.m);
  else refreshPagesSoon();
}

/* ---------------- Keyboard + menu ---------------- */
function onKey(e) {
  if (!st.items.length) return;
  const sel = [...st.sel].sort((a, b) => a - b);
  const cur = st.anchor ?? sel[0] ?? st.cur ?? 0;
  const n = st.items.length;
  const k = e.key;
  if ((k === 'ArrowUp' || k === 'ArrowDown') && e.altKey) {
    e.preventDefault(); e.stopPropagation();
    if (sel.length) nudge(k === 'ArrowUp' ? -1 : 1);
    return;
  }
  if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'Home' || k === 'End') {
    e.preventDefault(); e.stopPropagation();
    const j = k === 'Home' ? 0 : k === 'End' ? n - 1 : Math.max(0, Math.min(n - 1, cur + (k === 'ArrowUp' ? -1 : 1)));
    if (e.shiftKey && st.anchor != null) { const a = Math.min(st.anchor, j), b = Math.max(st.anchor, j); st.sel = new Set(Array.from({ length: b - a + 1 }, (_, q) => a + q)); markSel(); }
    else setSel([j], j);
    st.items[j].scrollIntoView({ block: 'nearest' });
    goto(j, false);
    return;
  }
  if (k === 'Enter' && sel.length) { e.preventDefault(); goto(sel[0], true); return; }
  if ((k === 'Delete' || k === 'Backspace') && sel.length) { e.preventDefault(); e.stopPropagation(); deletePages(sel); return; }
  if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'a') { e.preventDefault(); e.stopPropagation(); setSel(Array.from({ length: n }, (_, q) => q), 0); }
}

function onContext(e) {
  const it = e.target.closest('.pg-it');
  if (!it) return;
  e.preventDefault();
  const i = +it.dataset.i;
  if (!st.sel.has(i)) setSel([i], i);
  pageMenu(e.clientX, e.clientY);
}

function pageMenu(x, y) {
  const sel = [...st.sel].sort((a, b) => a - b);
  if (!sel.length) return;
  const n = st.items.length, ed = editable();
  const one = sel.length === 1;
  const what = one ? 'halaman ' + (sel[0] + 1) : sel.length + ' halaman';
  const en = () => ed;
  openMenu({ x, y }, [
    { label: one ? 'Halaman ' + (sel[0] + 1) : sel.length + ' halaman dipilih', disabled: true, enabled: () => false },
    { sep: true },
    { label: 'Pindah ke atas', icon: 'arrow_upward', kbd: 'Alt+↑', run: () => nudge(-1), enabled: () => ed && sel[0] > 0 },
    { label: 'Pindah ke bawah', icon: 'arrow_downward', kbd: 'Alt+↓', run: () => nudge(1), enabled: () => ed && sel[sel.length - 1] < n - 1 },
    { label: 'Pindah ke halaman pertama', icon: 'vertical_align_top', run: () => movePages(sel, 0), enabled: () => ed && !isNoop(sel, 0) },
    { label: 'Pindah ke halaman terakhir', icon: 'vertical_align_bottom', run: () => movePages(sel, n), enabled: () => ed && !isNoop(sel, n) },
    { label: 'Pindah ke halaman…', icon: 'low_priority', run: () => moveTo(sel), enabled: en },
    { sep: true },
    { label: 'Duplikat ' + what, icon: 'library_add', run: () => duplicatePages(sel), enabled: en },
    { label: 'Sisipkan halaman kosong sebelumnya', icon: 'note_add', run: () => blankPage(sel[0]), enabled: en },
    { label: 'Sisipkan halaman kosong sesudahnya', icon: 'note_add', run: () => blankPage(sel[sel.length - 1] + 1), enabled: en },
    { sep: true },
    { label: 'Buka halaman', icon: 'open_in_new', run: () => goto(sel[0], true) },
    { label: 'Hapus ' + what, icon: 'delete', kbd: 'Del', run: () => deletePages(sel), enabled: () => ed && sel.length < n },
  ]);
}

function nudge(dir) {
  const m = model();
  const sel = expand(m, [...st.sel].sort((a, b) => a - b));
  if (!sel.length) return;
  // move past one whole neighbouring group
  let k;
  if (dir < 0) { if (sel[0] === 0) return; k = sel[0] - 1; while (k > 0 && m.cont[k]) k--; }
  else { const b = sel[sel.length - 1]; if (b >= m.n - 1) return; k = b + 2; while (k < m.n && m.cont[k]) k++; }
  movePages(sel, k, m);
}
async function moveTo(sel) {
  const n = st.items.length;
  const v = await ask({ title: 'Pindah ke halaman', label: `Nomor tujuan (1–${n}). Halaman yang dipilih akan menjadi halaman ini.`, type: 'number', value: String(sel[0] + 1), ok: 'Pindah' });
  const t = parseInt(v, 10);
  if (!t || t < 1 || t > n) return;
  // index among the pages that remain, so the first selected page ends up numbered t
  const rest = Array.from({ length: n }, (_, i) => i).filter(i => !sel.includes(i));
  const k = t - 1 >= rest.length ? n : rest[t - 1];
  movePages(sel, k);
}

/* ---------------- Document model ---------------- */
// Splits the body into the nodes shown on each page. A list running over a page break is split into two lists
// (the second keeps its numbering via `start`). Blocks taller than a page tie pages together (cont[k] = page k
// continues page k-1), those pages always move as one.
function model() {
  const n = E.pageCount, g = E.geo, po = E.pageOf;
  const P = Array.from({ length: n }, (_, i) => ({ nodes: [], floats: [], o: g.pages[i]?.o || g.base, hard: false }));
  const cont = new Array(n + 1).fill(false);
  const clamp = v => Math.max(0, Math.min(n - 1, v));
  for (const img of E.body.querySelectorAll(FLOAT)) P[clamp(+img.dataset.pg || 0)].floats.push(img);
  let cp = 0;
  const tie = (a, z) => { for (let k = a + 1; k <= Math.min(z, n - 1); k++) cont[k] = true; };
  for (const c of [...E.body.childNodes]) {
    if (c.nodeType !== 1) { P[cp].nodes.push(c); continue; }
    if (c.matches(FLOAT)) continue;
    if (c.tagName === 'HR' && c.classList.contains('pb')) { const p = clamp(po.get(c) ?? cp); P[p].hard = true; cp = p; continue; }
    if (c.tagName === 'UL' || c.tagName === 'OL') {
      const kids = [...c.children];
      const pg = []; let last = cp;
      for (const li of kids) { const q = li.tagName === 'LI' ? po.get(li) : null; last = clamp(q ?? last); pg.push(last); }
      if (!kids.length) { P[cp].nodes.push(c); continue; }
      const r = span(c);
      if (pg[0] === pg[pg.length - 1]) {
        P[pg[0]].nodes.push(c); cp = pg[0];
        if (r) tie(pg[0], r[1]);
        continue;
      }
      // split at page changes (only planned here: the DOM is changed in rebuild, after the undo snapshot)
      let piece = null, pp = -1, idx = 0;
      const base = c.tagName === 'OL' ? (parseInt(c.getAttribute('start'), 10) || 1) : 0;
      const tops = kids.map(li => [relY(li), li.offsetHeight]);
      kids.forEach((li, j) => {
        if (pg[j] !== pp) {
          piece = { list: c, first: j === 0, start: base + idx, lis: [] };
          P[pg[j]].nodes.push(piece); pp = pg[j];
        }
        piece.lis.push(li);
        if (li.tagName === 'LI') idx++;
        tie(pg[j], pageAtY(tops[j][0] + Math.max(1, tops[j][1]) - 1));
      });
      cp = pp;
      continue;
    }
    const r = span(c);
    const a = clamp(r ? r[0] : cp);
    P[a].nodes.push(c); cp = a;
    if (r) tie(a, r[1]);
  }
  // groups of pages that move together
  const groups = [], gOf = new Array(n);
  for (let i = 0; i < n; i++) { if (i === 0 || !cont[i]) groups.push([]); groups[groups.length - 1].push(i); gOf[i] = groups.length - 1; }
  return { n, P, cont, groups, gOf };
}
const expand = (m, sel) => { const s = new Set(); for (const i of sel) if (i < m.n) for (const k of m.groups[m.gOf[i]]) s.add(k); return [...s].sort((a, b) => a - b); };

const isBlock = x => x.nodeType === 1;
// Rebuilds the body from a page order: entries { g: group index, dup } or { blank: true, o }.
// Only boundaries that changed get a hard page break; untouched neighbours keep flowing as before.
function rebuild(m, entries) {
  const out = [];
  let prevLast = null, prevO = null, page = 0, baseO = null;
  entries.forEach((en, k) => {
    const pages = en.blank ? [null] : m.groups[en.g];
    const first = pages[0];
    const o = en.blank ? (en.o || prevO || E.geo.base) : m.P[first].o;
    if (k === 0) baseO = o;
    else {
      const soft = !en.blank && !en.dup && prevLast != null && first === prevLast + 1 && !m.P[prevLast].hard;
      if (!soft) {
        const hr = document.createElement('hr');
        hr.className = 'pb' + (o !== prevO ? ' sb' : '');
        if (o !== prevO) hr.dataset.o = o;
        out.push(hr);
      }
    }
    let host = null;
    pages.forEach((pi, j) => {
      let nodes = (pi == null ? [] : m.P[pi].nodes).map(x => x.list ? listPiece(x, en.dup) : en.dup ? x.cloneNode(true) : x);
      let floats = pi == null ? [] : m.P[pi].floats;
      if (en.dup) {
        floats = floats.map(x => x.cloneNode(true));
        nodes.forEach(x => { if (x.nodeType === 1) { x.querySelectorAll(FLOAT).forEach(f => f.remove()); freshIds(x); } });
        nodes = nodes.filter(x => !(x.nodeType === 1 && x.matches(FLOAT)));
      }
      if (j === 0 && !nodes.some(isBlock)) nodes = [...nodes, h('p', null, h('br'))];
      out.push(...nodes);
      if (j === 0) host = nodes.find(x => x.nodeType === 1 && /^(P|H[1-6])$/.test(x.tagName)) || null;
      for (const img of floats) {
        img.dataset.pg = String(page + j);
        img.classList.remove('sel'); if (!img.className) img.removeAttribute('class');
        if (host && img.tagName === 'IMG') host.prepend(img); else out.push(img);
      }
    });
    page += pages.length;
    prevLast = en.blank ? null : pages[pages.length - 1];
    prevO = en.blank ? o : m.P[prevLast].o;
  });
  return { out, baseO };
}
// A list split at a page break: the first piece is the list itself, the next ones are new lists that keep the numbering.
function listPiece(x, dup) {
  if (dup) {
    const l = x.list.cloneNode(false);
    if (l.tagName === 'OL' && !x.first) l.setAttribute('start', String(x.start));
    x.lis.forEach(li => l.append(li.cloneNode(true)));
    return l;
  }
  if (x.first) { x.list.replaceChildren(...x.lis); return x.list; }
  const l = x.list.cloneNode(false);
  if (l.tagName === 'OL') l.setAttribute('start', String(x.start));
  l.append(...x.lis);
  return l;
}
// Copies get their own comment / footnote / element ids so the duplicate is independent of the original.
function freshIds(node) {
  if (node.nodeType !== 1) return;
  node.querySelectorAll?.('[id]').forEach(x => x.removeAttribute('id'));
  if (node.id) node.removeAttribute('id');
  const all = [node, ...node.querySelectorAll('*')];
  for (const x of all) {
    if (x.classList?.contains('cmt')) { x.replaceWith(...x.childNodes); continue; }
    if (x.tagName === 'SUP' && x.classList.contains('fn') && x.dataset.fn) {
      const id = 'fn' + uid(6);
      E.doc.footnotes[id] = E.doc.footnotes[x.dataset.fn] || '';
      x.dataset.fn = id;
    }
  }
}

function apply(m, entries, newSel, msg) {
  const g0 = E.geo;
  E.hist.before();
  const { out, baseO } = rebuild(m, entries);
  E.body.replaceChildren(...out);
  if (!g0.pageless && baseO && baseO !== g0.base) E.doc.page.orient = baseO;
  E.changed();
  E.paginateNow();
  refreshPages();
  if (newSel) { setSel(newSel, newSel[0]); st.items[newSel[0]]?.scrollIntoView({ block: 'nearest' }); goto(newSel[0], false); }
  E.updateStatus?.();
  if (msg) toast(msg, { action: 'Urungkan', onAction: () => E.hist.undo() });
}

// Moves the selected pages so they start at slot k (0 = before the first page, n = after the last).
export function movePages(sel, k, m = model()) {
  if (!editable()) return;
  sel = expand(m, sel);
  if (!sel.length || isNoop(sel, k)) return;
  while (k > 0 && k < m.n && m.cont[k]) k--;
  const gs = [...new Set(sel.map(i => m.gOf[i]))];
  const all = m.groups.map((_, gi) => gi);
  const rest = all.filter(gi => !gs.includes(gi));
  const slot = k >= m.n ? m.groups.length : m.gOf[k];
  let at = rest.findIndex(gi => gi >= slot); if (at < 0) at = rest.length;
  const order = [...rest.slice(0, at), ...gs, ...rest.slice(at)];
  const start = order.slice(0, at).reduce((a, gi) => a + m.groups[gi].length, 0);
  const newSel = Array.from({ length: sel.length }, (_, q) => start + q);
  const from = sel.length === 1 ? 'Halaman ' + (sel[0] + 1) : sel.length + ' halaman';
  apply(m, order.map(g => ({ g })), newSel, `${from} dipindah ke ${sel.length === 1 ? 'halaman ' + (start + 1) : 'halaman ' + (start + 1) + '–' + (start + sel.length)}`);
}

export function duplicatePages(sel) {
  if (!editable()) return;
  const m = model();
  sel = expand(m, sel);
  const gs = [...new Set(sel.map(i => m.gOf[i]))];
  const lastG = gs[gs.length - 1];
  const entries = [];
  for (let gi = 0; gi < m.groups.length; gi++) { entries.push({ g: gi }); if (gi === lastG) gs.forEach(x => entries.push({ g: x, dup: true })); }
  const start = m.groups[lastG][m.groups[lastG].length - 1] + 1;
  apply(m, entries, Array.from({ length: sel.length }, (_, q) => start + q), (sel.length === 1 ? 'Halaman ' + (sel[0] + 1) : sel.length + ' halaman') + ' diduplikat');
}

export function blankPage(k) {
  if (!editable()) return;
  const m = model();
  while (k > 0 && k < m.n && m.cont[k]) k--;
  const slot = k >= m.n ? m.groups.length : m.gOf[k];
  const entries = [];
  const o = m.P[Math.max(0, Math.min(m.n - 1, k - 1))].o;
  for (let gi = 0; gi <= m.groups.length; gi++) { if (gi === slot) entries.push({ blank: true, o }); if (gi < m.groups.length) entries.push({ g: gi }); }
  const at = slot >= m.groups.length ? m.n : m.groups[slot][0];
  apply(m, entries, [at], 'Halaman kosong disisipkan sebagai halaman ' + (at + 1));
}

export function deletePages(sel) {
  if (!editable()) return;
  const m = model();
  sel = expand(m, sel);
  if (sel.length >= m.n) { toast('Tidak bisa menghapus semua halaman'); return; }
  const gs = new Set(sel.map(i => m.gOf[i]));
  const entries = m.groups.map((_, gi) => ({ g: gi })).filter(e => !gs.has(e.g));
  const nxt = Math.min(sel[0], m.n - sel.length - 1);
  apply(m, entries, [Math.max(0, nxt)], (sel.length === 1 ? 'Halaman ' + (sel[0] + 1) : sel.length + ' halaman') + ' dihapus');
}

export const _test = { model, movePages, duplicatePages, blankPage, deletePages };
