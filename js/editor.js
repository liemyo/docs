// Editor core: lifecycle, history, selection, input pipeline, layout and persistence.
import { E, Prefs, savePrefs, me } from './state.js';
import * as Lock from './lock.js';
import { h, icon, toast, debounce, keyOf, openMenu, closeMenus, menuOpen, dialogOpen, dataURLtoBlob, esc } from './ui.js';
import { Store } from './store.js';
import { waitForBody } from './recover.js';
import { normalizeDoc, applyStyleVars, newDoc } from './docmodel.js';
import { ensureFontsIn, ensureFont } from './fonts.js';
import { buildEditor, updateToolbar, setSaveState, updateStatus, layoutToolbar, refreshAvatar } from './chrome.js';
import { paginateNow, caretPage, pageAtY, SX_PROPS, clientToPage, pageVis } from './paginate.js';
import { mergeDocs } from './sharing.js';
import { eq } from './live.js';
import { CMD, run, KBD, item, tableItems } from './commands.js';
import * as F from './format.js';
import * as T from './tables.js';
import * as Img from './images.js';
import * as TB from './textbox.js';
import { imageTool } from './imgedit.js';
import * as L from './links.js';
import * as R from './review.js';
import * as P from './panels.js';
import * as N from './insert.js';
import { sanitize, textToHtml } from './sanitize.js';
import { onSpace, onEnter, smartQuote, fixAfterParagraph } from './autoformat.js';
import { initRuler, drawRuler, updateMarkers } from './ruler.js';
import { refreshFind, findOpen, closeFind } from './find.js';
import { enterHF, exitHF } from './hf.js';
import { countText } from './dialogs.js';
import { refreshPagesSoon } from './pages.js';

const INLINE = /^(SPAN|B|I|U|S|A|STRONG|EM|SUB|SUP|BR|IMG|FONT|CODE|MARK|INS|DEL|STRIKE)$/;
const BLOCKY = /^(P|H[1-6]|UL|OL|TABLE|BLOCKQUOTE|PRE|HR|DIV)$/;
const off = [];
const listen = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); off.push(() => t.removeEventListener(ev, fn, o)); };

/* ---------------- History ---------------- */
const H = E.hist = {
  u: [], r: [], grp: null, t: 0, max: 250,
  snap() { return { html: E.body.innerHTML, sel: selPath(), orient: E.doc?.page?.orient }; },
  push(s) { this.u.push(s); if (this.u.length > this.max) this.u.shift(); this.r.length = 0; },
  typing(kind) {
    if (this.grp !== kind) { this.flush(); this.push(this.snap()); this.grp = kind; }
    clearTimeout(this.t);
    this.t = setTimeout(() => this.flush(), 900);
  },
  flush() { clearTimeout(this.t); this.grp = null; },
  before() { if (E.previewing) return; this.flush(); this.push(this.snap()); },
  undo() { this.flush(); const s = this.u.pop(); if (!s) return; this.r.push(this.snap()); this.apply(s); },
  redo() { this.flush(); const s = this.r.pop(); if (!s) return; this.u.push(this.snap()); this.apply(s); },
  apply(s) { Img.deselect(); if (s.orient && E.doc.page.orient !== s.orient) E.doc.page.orient = s.orient; E.body.innerHTML = s.html; E.body.querySelectorAll('img.sel').forEach(i => { i.classList.remove('sel'); if (!i.className) i.removeAttribute('class'); }); E.body.querySelectorAll('.tbox.on').forEach(b => b.classList.remove('on')); TB.reset(); setSelPath(s.sel); E.changed(); E.updateToolbar(); },
  reset() { this.u = []; this.r = []; this.flush(); },
};
function nodePath(n) {
  const p = [];
  while (n && n !== E.body) { const par = n.parentNode; if (!par) return null; p.unshift(Array.prototype.indexOf.call(par.childNodes, n)); n = par; }
  return n === E.body ? p : null;
}
function nodeAt(p) { let n = E.body; for (const i of p) { n = n?.childNodes[i]; if (!n) return null; } return n; }
function selPath() {
  const s = getSelection();
  if (!s.rangeCount || !E.body.contains(s.anchorNode)) return null;
  return { a: nodePath(s.anchorNode), ao: s.anchorOffset, f: nodePath(s.focusNode), fo: s.focusOffset };
}
function setSelPath(p) {
  if (!p?.a || !p.f) return;
  const a = nodeAt(p.a), f = nodeAt(p.f);
  if (!a || !f) return;
  const mx = n => n.nodeType === 3 ? n.data.length : n.childNodes.length;
  try { E.body.focus({ preventScroll: true }); getSelection().setBaseAndExtent(a, Math.min(p.ao, mx(a)), f, Math.min(p.fo, mx(f))); } catch {}
}

/* ---------------- Selection helpers ---------------- */
E.canEdit = () => E.mode !== 'view' && !E.previewing && !!E.doc;
E.range = () => {
  const s = getSelection();
  if (s.rangeCount) {
    const r = s.getRangeAt(0);
    const el = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    if (el?.closest?.('[contenteditable="true"]') && E.root?.contains(el)) return r;
  }
  return E.lastRange?.startContainer?.isConnected ? E.lastRange : null;
};
E.restoreSel = () => {
  const ed = E.lastEd?.isConnected ? E.lastEd : E.body;
  if (document.activeElement !== ed) ed.focus({ preventScroll: true });
  const lr = E.lastRange;
  if (lr && lr.startContainer.isConnected && ed.contains(lr.startContainer)) {
    const s = getSelection();
    const cur = s.rangeCount ? s.getRangeAt(0) : null;
    if (!cur || cur.compareBoundaryPoints(Range.START_TO_START, lr) !== 0 || cur.compareBoundaryPoints(Range.END_TO_END, lr) !== 0) { s.removeAllRanges(); s.addRange(lr); }
  }
};

/* ---------------- Commands ---------------- */
E.exec = (cmd, val = null) => {
  if (!cmd || !E.canEdit()) return;
  E.restoreSel();
  H.before();
  document.execCommand('styleWithCSS', false, true);
  document.execCommand(cmd, false, val);
  E.changed();
  E.updateToolbar();
};
E.insertText = text => {
  if (!E.canEdit() || !text) return;
  E.restoreSel();
  if (E.mode === 'suggest') { R.insert(text); return; }
  H.typing('ins');
  document.execCommand('insertText', false, text);
};
E.insertPlain = text => {
  text = String(text).replace(/\r\n?/g, '\n');
  if (!text.includes('\n')) return E.insertText(text);
  if (E.mode === 'suggest') return R.insert(text.replace(/\n+/g, ' '));
  E.insertHTML(textToHtml(text));
};
E.insertHTML = html => {
  if (!E.canEdit()) return;
  E.restoreSel();
  const r = E.range();
  if (!r) return;
  H.before();
  insertFragment(r, html);
  postInsert();
  if (E.lastEd && E.lastEd !== E.body && E.lastEd.isConnected) E.lastEd.dispatchEvent(new Event('input', { bubbles: true }));
  E.changed();
};
function insertFragment(r, html) {
  r.deleteContents();
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const frag = tpl.content;
  const nodes = [...frag.childNodes];
  if (!nodes.length) return;
  const s = getSelection();
  const hasBlock = nodes.some(n => n.nodeType === 1 && BLOCKY.test(n.tagName));
  const caretAfter = n => { const rr = document.createRange(); rr.setStartAfter(n); rr.collapse(true); s.removeAllRanges(); s.addRange(rr); };
  if (!hasBlock) { const last = nodes[nodes.length - 1]; r.insertNode(frag); caretAfter(last); return; }
  const startEl = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
  const container = startEl.closest('td, th, .hf-in, .fn-text, .tbox-in, .doc-body') || E.body;
  let blk = startEl === container ? container.childNodes[r.startOffset] || null : startEl;
  while (blk && blk.parentNode !== container) blk = blk.parentNode;
  if (!blk) { container.append(frag); caretAfter(nodes[nodes.length - 1]); return; }
  if (/^(UL|OL|TABLE|HR|DIV)$/.test(blk.tagName || '') || blk.nodeType !== 1) {
    blk.after(frag);
    const next = nodes[nodes.length - 1];
    placeAfterBlock(next);
    return;
  }
  const tail = document.createRange();
  tail.setStart(r.startContainer, r.startOffset);
  tail.setEnd(blk, blk.childNodes.length);
  const rest = tail.extractContents();
  const nb = blk.cloneNode(false);
  nb.removeAttribute('id');
  nb.append(rest);
  blk.after(nb);
  nb.before(frag);
  const empty = el => !el.textContent.replace(/​/g, '') && !el.querySelector('img, .eq, .chip, sup.fn, hr, table');
  if (empty(blk)) blk.remove();
  const lastIns = nodes[nodes.length - 1];
  if (empty(nb)) {
    if (lastIns.nodeType === 1 && /^(P|H[1-6])$/.test(lastIns.tagName)) { nb.remove(); placeEnd(lastIns); return; }
    nb.innerHTML = '<br>';
  }
  s.removeAllRanges();
  const rr = document.createRange();
  rr.setStart(nb, 0); rr.collapse(true);
  s.addRange(rr);
}
function placeAfterBlock(el) {
  let n = el.nextElementSibling;
  if (!n || !/^(P|H[1-6])$/.test(n.tagName)) { n = document.createElement('p'); n.innerHTML = '<br>'; el.after(n); }
  const r = document.createRange(); r.setStart(n, 0); r.collapse(true);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
function placeEnd(el) {
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}
function postInsert() {
  for (const img of E.body.querySelectorAll('img[src^="data:"]')) {
    const id = E.addAsset(img.getAttribute('src'));
    img.dataset.asset = id;
    img.src = E.assetURL(id);
  }
  E.body.querySelectorAll('font[size="7"]').forEach(f => f.removeAttribute('size'));
  normalizeBody();
  N.renderEquations();
  ensureFontsIn(E.body.innerHTML.slice(0, 200000));
}

/* ---------------- Assets ---------------- */
E.addAsset = dataUrl => {
  for (const [k, v] of Object.entries(E.doc.assets)) if (v === dataUrl) return k;
  const id = 'a' + Math.random().toString(36).slice(2, 10);
  E.doc.assets[id] = dataUrl;
  return id;
};
E.assetURL = id => {
  if (E.assets.has(id)) return E.assets.get(id);
  const d = E.doc?.assets?.[id];
  if (!d) return '';
  const u = URL.createObjectURL(dataURLtoBlob(d));
  E.assets.set(id, u);
  return u;
};
E.hydrate = html => {
  const t = document.createElement('template');
  t.innerHTML = html || '<p><br></p>';
  t.content.querySelectorAll('img[data-asset]').forEach(i => i.setAttribute('src', E.assetURL(i.dataset.asset)));
  const d = document.createElement('div'); d.append(t.content);
  return d.innerHTML;
};
E.serialize = () => {
  const c = E.body.cloneNode(true);
  c.querySelectorAll('[style]').forEach(el => { for (const k of SX_PROPS) el.style.removeProperty(k); if (!el.getAttribute('style')) el.removeAttribute('style'); });
  c.querySelectorAll('img[data-asset]').forEach(i => i.setAttribute('src', ''));
  c.querySelectorAll('.eq').forEach(x => x.replaceChildren());
  c.querySelectorAll('.tbox-in').forEach(x => x.setAttribute('contenteditable', 'true'));
  c.querySelectorAll('.cell-sel, .on, .sel').forEach(x => { x.classList.remove('cell-sel', 'on', 'sel'); if (!x.className) x.removeAttribute('class'); });
  return c.innerHTML;
};
function makePreview(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  const kids = [...t.content.children].slice(0, 40);
  let out = '';
  for (const k of kids) { k.querySelectorAll('img').forEach(i => i.removeAttribute('src')); out += k.outerHTML; if (out.length > 16000) break; }
  return out;
}

/* ---------------- Change pipeline ---------------- */
let pagPending = false;
E.paginate = () => {
  if (pagPending) return;
  pagPending = true;
  requestAnimationFrame(() => { pagPending = false; E.paginateNow(); });
};
E.paginateNow = () => {
  if (!E.doc || E.dead) return;
  paginateNow();
  if (N.renderTocs()) paginateNow();
  refreshPagesSoon();
};
const saveSoon = debounce(() => E.save(), 700);
const uiSoon = debounce(() => {
  if (E.dead) return;
  E._wc = countText(E.body.innerText || '');
  updateStatus();
  P.refreshOutline();
  R.renderCards();
  refreshFind();
  if (E.doc.citations.length) P.updateCitations();
  if (E.view.panel === 'suggest') P.refreshPanel();
}, 320);
E.changed = () => {
  if (!E.doc || E.previewing) return;
  E.dirty = true;
  setSaveState('saving');
  saveSoon();
  E.paginate();
  uiSoon();
};
E.save = async () => {
  if (!E.doc || E.previewing) return;
  saveSoon.cancel();
  N.gcFootnotes();
  let html = E.serialize();
  // another device / tab saved this document since we last read or wrote it: merge its copy in first
  try {
    const m = E._base ? await Store.meta(E.doc.id) : null;
    if (m && E._baseMod && m.modified !== E._baseMod && !E.dead) {
      const d = await Store.get(E.doc.id), theirs = d && docState(d.html, d);
      if (theirs && !eq(theirs, E._base)) {
        const mine = docState(html), x = mergeDocs(E._base, mine, theirs);
        E.doc.assets = { ...(d.assets || {}), ...E.doc.assets };
        if (!eq(x, mine)) { applyState(x); html = E.serialize(); }
      }
    }
  } catch { }
  E.doc.html = html;
  if (E.dirty) E.doc.modified = Date.now();
  E.doc.preview = makePreview(html);
  E.doc.words = E._wc?.words ?? countText(E.body.innerText || '').words;
  E.doc.title = E.doc.title || 'Dokumen tanpa judul';
  try {
    const base = docState(html);
    await Store.put(E.doc);
    E._base = base; E._baseMod = E.doc.modified;
    E.dirty = false;
    setSaveState('saved');
    P.maybeAutoVersion();
  } catch (e) {
    console.error(e);
    setSaveState('error');
    toast('Gagal menyimpan. Penyimpanan browser mungkin penuh — unduh salinan dokumen Anda.');
  }
};
E.updateToolbar = o => updateToolbar(o);
E.updateStatus = () => updateStatus();
E.renderCards = () => R.renderCards();
E.openPanel = k => P.openPanel(k);
E.refreshPanel = () => P.refreshPanel();
E.refreshAvatar = () => refreshAvatar();
E.wordCount = () => E._wc || countText(E.body.innerText || '');
E.caretPage = () => caretPage();
E.scrollPage = () => {
  const c = E.canvas, cr = c.getBoundingClientRect();
  return clientToPage(cr.left + c.clientWidth / 2, cr.top + c.clientHeight / 2).pg;
};
E.minZoom = () => (E.geo?.cols > 1 ? .1 : .3);
const hdrPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 0;
// Scrolls so page i (where it is shown) starts just under the toolbar.
E.scrollToPage = (i, smooth = false) => {
  const c = E.canvas, v = pageVis(i), z = E.zoom, pr = E.pages.getBoundingClientRect(), cr = c.getBoundingClientRect();
  const o = { top: Math.max(0, c.scrollTop + pr.top - cr.top + v.y * z - hdrPx() - 14), behavior: smooth ? 'smooth' : 'auto' };
  const L = pr.left + v.x * z, R = L + v.w * z;
  if (L < cr.left + 8 || R > cr.right - 8) o.left = Math.max(0, c.scrollLeft + L - cr.left - Math.max(16, (c.clientWidth - v.w * z) / 2));
  c.scrollTo(o);
};
// Page view: 1 = pages under each other, 2 = left & right (side by side), 3+ = that many pages per row. Still editable.
E.setCols = (n, { quiet = false } = {}) => {
  n = Math.max(1, Math.min(12, Math.round(+n) || 1));
  if (n > 1 && E.doc.page.pageless) { toast('Tampilan halaman hanya untuk tata letak cetak'); return; }
  const cur = E.caretPage?.() ?? E.scrollPage();
  const keep = E.scrollPage();
  E.cols = n;
  if (n > 2) E.lastMany = Prefs.lastMany = n;
  Prefs.cols = n; savePrefs();
  E.zoomFit = true;
  E.paginateNow();
  E.layout();
  E.scrollToPage(cur != null && Math.abs(cur - keep) <= Math.max(2, n) ? cur : keep);
  Img.position();
  updateToolbar(); updateStatus();
  if (!quiet) toast(n === 1 ? 'Satu halaman' : n === 2 ? 'Dua halaman berdampingan — kiri & kanan' : `${n} halaman per baris — gulir untuk melihat semuanya`);
};
E.drawEdit = img => N.drawingDialog(img);
E.imgTool = (kind, img) => imageTool(kind, img);
E.imgDouble = img => openImage(img);
E.imgContext = (e, img) => imageMenu(e, img);
E.imgCopy = (img, cut) => Img.copyImage(img, { cut });
E.chartEdit = img => N.chartDialog(img);

/* ---------------- Layout, zoom, view ---------------- */
E.applyDocStyles = () => {
  applyStyleVars(E.body, E.doc.styles);
  applyStyleVars(E.fg, E.doc.styles);
  for (const s of Object.values(E.doc.styles || {})) if (s?.font) ensureFont(s.font);
  E.paginate();
};
E.layout = () => {
  if (!E.geo || E.dead) return;
  const g = E.geo;
  if (E.zoomFit && !E.printing) {
    const lp = E.left ? E.left.offsetWidth + 24 : 0, rp = E.right ? E.right.offsetWidth + 24 : 0;
    const avail = E.canvas.clientWidth - lp - rp - (innerWidth < 760 ? 16 : 48);
    E.zoom = Math.max(E.minZoom(), Math.min(2, avail / (g.cols > 1 ? g.GW : g.PW)));
    if (!g.pageless && innerWidth >= 760) E.zoom = Math.min(E.zoom, 1);
  }
  const z = E.zoom;
  const focus = E.root.classList.contains('focus');
  document.documentElement.style.setProperty('--hdr-h', (focus ? 0 : E.ui.top.offsetHeight + 8) + 'px');
  E.root.classList.toggle('multi', g.cols > 1);
  const W = (g.cols > 1 ? g.GW : g.PW) * z, Hh = (parseFloat(E.pages.style.height) || g.PH) * z;
  E.pages.style.transform = z === 1 ? '' : `scale(${z})`;
  E.zoomer.style.width = W + 'px';
  E.zoomer.style.height = Hh + 'px';
  const cw = E.canvas.clientWidth;
  const lp = E.left ? E.left.offsetWidth + 24 : 0;
  const rp = E.right ? E.right.offsetWidth + 24 : 0;
  const cmtW = 324;
  const hasCards = !!(E.draft || E.doc.comments.some(c => !c.resolved) || E.body.querySelector('.sg'));
  const pad = innerWidth < 760 ? 8 : 16;   // phone: the page(s) sit 8 px from both edges
  let left = Math.max(lp + pad, (cw - W) / 2);
  let fits = cw - rp - (left + W) >= cmtW;
  if (hasCards && !fits) { const l2 = cw - rp - cmtW - W; if (l2 >= lp + 16) { left = l2; fits = true; } }
  if (left + W + pad > cw - rp) left = Math.max(lp + pad, cw - rp - W - pad);
  left = Math.max(innerWidth < 760 ? 8 : 12, left);
  E.view.cmtFits = fits || (cw - rp - lp - W - 32 >= cmtW);
  E.zoomer.style.marginLeft = left + 'px';
  E.cmtCol.style.left = left + W + 18 + 'px';
  E.inner.style.width = Math.max(cw, left + W + (hasCards && fits ? cmtW : 0) + 16) + 'px';
  drawRuler();
  R.renderCards();
  Img.position();
  updateStatus();
};
E.setZoom = v => {
  const frac = (E.canvas.scrollTop + E.canvas.clientHeight / 3) / Math.max(1, E.canvas.scrollHeight);
  if (v === 'fit') E.zoomFit = true;
  else { E.zoomFit = false; E.zoom = Math.max(E.minZoom(), Math.min(3, v)); }
  if (E.doc.page.pageless) E.paginateNow();
  E.layout();
  E.canvas.scrollTop = frac * E.canvas.scrollHeight - E.canvas.clientHeight / 3;
  updateToolbar();
};
// Zoom to z keeping the paper point under the pointer (cx, cy) in place — trackpad pinch / Ctrl+scroll.
E.zoomAt = (z, cx, cy) => {
  const c = E.canvas, z0 = E.zoom;
  z = Math.max(E.minZoom(), Math.min(3, Math.round(z * 1000) / 1000));
  if (Math.abs(z - z0) < .0005 && !E.zoomFit) return;
  const cr = c.getBoundingClientRect();
  if (cx == null) { cx = cr.left + c.clientWidth / 2; cy = cr.top + c.clientHeight / 2; }
  const zr = E.zoomer.getBoundingClientRect();
  const px = (cx - zr.left) / z0, py = (cy - zr.top) / z0;
  E.zoomFit = false; E.zoom = z;
  if (E.doc.page.pageless) E.paginateNow();
  E.layout();
  const zr2 = E.zoomer.getBoundingClientRect();
  c.scrollLeft += zr2.left + px * z - cx;
  c.scrollTop += zr2.top + py * z - cy;
  updateToolbar();
};
E.applyView = () => {
  E.root.classList.toggle('no-ruler', !E.view.ruler);
  E.root.classList.toggle('pageless', !!E.doc.page.pageless);
  E.body.classList.toggle('show-np', E.view.np);
  E.paginateNow();
  E.layout();
};
E.togglePageless = force => {
  const v = force ?? !E.doc.page.pageless;
  if (!!E.doc.page.pageless === v) return;
  H.before();
  E.doc.page.pageless = v;
  E.changed();
  E.applyView();
  updateStatus();
};
E.setMode = m => {
  if (E.mode === m) return;
  if (m !== 'view' && E.doc.trashed) { toast('Dokumen di sampah hanya dapat dilihat'); return; }
  exitHF();
  E.mode = m;
  E.root.dataset.mode = m;
  E.body.contentEditable = m === 'view' || E.previewing ? 'false' : 'true';
  E.fg.querySelectorAll('.fn-text').forEach(t => t.contentEditable = m === 'view' ? 'false' : 'true');
  E.body.querySelectorAll('.tbox-in').forEach(t => t.contentEditable = m === 'view' || E.previewing ? 'false' : 'true');
  Img.deselect(); TB.deselect();
  R.renderCards();
  updateToolbar();
  toast({ edit: 'Mode mengedit', suggest: 'Mode menyarankan — perubahan Anda menjadi saran', view: 'Mode melihat — dokumen tidak dapat diubah' }[m]);
};
E.toggleFocus = force => {
  const on = force ?? !E.root.classList.contains('focus');
  E.root.classList.toggle('focus', on);
  if (!on && E.root.classList.contains('reading')) { E.root.classList.remove('reading'); if (E._modeBeforeRead) E.setMode(E._modeBeforeRead); }
  E.layout();
};
E.toggleRead = () => {
  const on = !E.root.classList.contains('reading');
  if (on) { E._modeBeforeRead = E.mode; E.root.classList.add('reading'); E.setMode('view'); E.toggleFocus(true); }
  else { E.toggleFocus(false); }
  updateStatus();
};
E.toggleCompact = () => {
  const c = E.ui.top.classList.toggle('compact');
  E.ui.compactBtn.replaceChildren(icon(c ? 'keyboard_arrow_down' : 'keyboard_arrow_up'));
  E.ui.compactBtn.dataset.tip = c ? 'Tampilkan menu' : 'Sembunyikan menu';
  requestAnimationFrame(() => { layoutToolbar(); E.layout(); });
};
E.toggleStar = async () => {
  E.doc.starred = !E.doc.starred;
  await Store.patch(E.doc.id, { starred: E.doc.starred });
  updateToolbar();
  toast(E.doc.starred ? 'Ditambahkan ke Berbintang' : 'Dihapus dari Berbintang');
};
E.setLang = l => { E.doc.lang = l; E.body.lang = l === 'en' ? 'en' : 'id'; E.changed(); updateStatus(); };
E.scrollToEl = (el, top) => {
  const r = el.getBoundingClientRect(), cr = E.canvas.getBoundingClientRect();
  const hdr = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr-h')) || 0;
  const target = top ? hdr + 50 : (cr.height - hdr) / 3 + hdr;
  E.canvas.scrollBy({ top: r.top - cr.top - target, behavior: 'smooth' });
};
E.copyFromVersion = async v => {
  const d = newDoc({ title: 'Salinan ' + E.doc.title, html: v.html, page: v.page, styles: v.styles, assets: E.doc.assets, footnotes: v.footnotes });
  await Store.put(d);
  toast('Salinan dibuat', { action: 'Buka', onAction: () => { location.hash = '#/d/' + d.id; } });
};

/* ---------------- Normalization ---------------- */
function normalizeBody() {
  const b = E.body;
  if (!b.firstElementChild && !b.textContent.trim()) {
    b.innerHTML = '<p><br></p>';
    const r = document.createRange(); r.setStart(b.firstChild, 0); r.collapse(true);
    if (document.activeElement === b) { const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    return;
  }
  const bad = [...b.childNodes].some(n => n.nodeType === 3 ? n.data.trim() : n.nodeType === 1 && INLINE.test(n.tagName));
  if (!bad) return;
  const s = getSelection();
  const sv = s.rangeCount ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : null;
  let p = null;
  for (const n of [...b.childNodes]) {
    const inl = n.nodeType === 3 || (n.nodeType === 1 && INLINE.test(n.tagName));
    if (inl) {
      if (n.nodeType === 3 && !n.data.trim() && !p) { n.remove(); continue; }
      if (!p) { p = document.createElement('p'); n.before(p); }
      p.append(n);
    } else p = null;
  }
  if (sv && sv[0]?.isConnected && sv[2]?.isConnected) try { s.setBaseAndExtent(...sv); } catch {}
}

/* ---------------- Input events ---------------- */
function onBeforeInput(e) {
  const t = e.inputType;
  if (t === 'historyUndo') { e.preventDefault(); H.undo(); return; }
  if (t === 'historyRedo') { e.preventDefault(); H.redo(); return; }
  if (!E.canEdit()) { e.preventDefault(); return; }
  if (Img.selected() && (t.startsWith('insert') || t.startsWith('delete'))) Img.deselect();
  if (E.mode === 'suggest' && R.beforeInput(e)) return;
  if (t === 'insertText' && Prefs.smartQuotes && (e.data === '"' || e.data === "'")) {
    e.preventDefault();
    H.typing('ins');
    document.execCommand('insertText', false, smartQuote(e.data));
    return;
  }
  H.typing(t.startsWith('delete') ? 'del' : 'ins');
}
function onInput(e) {
  const t = e.inputType;
  if (E.pendingSize) { if (F.convertFont7(E.pendingSize, true)) E.pendingSize = null; }
  if (t === 'insertParagraph') fixAfterParagraph();
  if (t === 'insertText' && / $/.test(e.data || '')) onSpace();
  if (t === 'insertText' && e.data === '@' && E.mode !== 'suggest') atMenu();
  else if (atOpen && t !== 'insertText') closeMenus(0);
  normalizeBody();
  E.changed();
}
function onKeyDown(e) {
  if (E.clickSpot && !e.metaKey && !e.ctrlKey && !/^(Shift|Alt|Meta|Control|CapsLock|Fn)$/.test(e.key)) E.clickSpot.live = false;   // typing / arrows: the caret leads again
  if (!E.canEdit()) return;
  if (e.isComposing) return;
  if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (T.onTab(e)) return;
    e.preventDefault();
    if (F.inTag('li')) { run(e.shiftKey ? 'outdent' : 'indent'); return; }
    if (!e.shiftKey) E.insertText('\t');
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && E.mode !== 'suggest') { if (onEnter(e)) return; }
  if ((e.key === 'Backspace' || e.key === 'Delete') && Img.selected()) { e.preventDefault(); Img.removeSelected(); return; }
  if (/^Arrow/.test(e.key)) { E.pendingSize = null; if (Img.selected()) Img.deselect(); }
}
function setClipboard(e, r) {
  const d = document.createElement('div');
  d.append(r.cloneContents());
  d.querySelectorAll('[style]').forEach(el => { for (const k of SX_PROPS) el.style.removeProperty(k); if (!el.getAttribute('style')) el.removeAttribute('style'); });
  d.querySelectorAll('img[data-asset]').forEach(i => { const v = E.doc.assets[i.dataset.asset]; if (v) i.setAttribute('src', v); });
  d.querySelectorAll('.cell-sel,.sel,.on').forEach(x => x.classList.remove('cell-sel', 'sel', 'on'));
  e.clipboardData.setData('text/html', '<meta name="generator" content="amatu-docs">' + d.innerHTML);
  e.clipboardData.setData('text/plain', r.toString());
}
// A selected picture: copy / cut just that picture (with its position), even when the focus is not in the page.
const imgClipTarget = e => {
  const img = Img.selected();
  if (!img || e.target.closest?.('input, textarea, select, .dlg')) return null;
  if (e.target.isContentEditable && !E.body.contains(e.target)) return null;   // header/footer, footnotes, comments
  const r = E.range();
  if (r && !r.collapsed && r.toString().trim() && !r.intersectsNode(img)) return null;
  return img;
};
function onImgClip(e) {
  const img = imgClipTarget(e);
  if (!img) return;
  e.stopPropagation();
  Img.copyImage(img, { ev: e, cut: e.type === 'cut' && E.canEdit() });
}
function onDocPaste(e) {
  // paste with the focus outside the page (e.g. right after dragging a picture) still goes into the document
  if (E.body.contains(e.target) || e.target.closest?.('input, textarea, select, .dlg, [contenteditable="true"]')) return;
  if (!Img.selected() && e.target !== document.body && !E.root?.contains(e.target)) return;
  onPaste(e);
}
function onCopy(e) {
  const r = E.range();
  if (!r || r.collapsed || !E.body.contains(r.commonAncestorContainer)) return;
  e.preventDefault();
  setClipboard(e, r);
  if (e.type === 'cut' && E.canEdit()) {
    if (E.mode === 'suggest') { R.beforeInput({ inputType: 'deleteByCut', preventDefault() {} }); return; }
    H.before();
    document.execCommand('delete');
    E.changed();
  }
}
async function onPaste(e) {
  if (!E.canEdit()) { e.preventDefault(); return; }
  const cd = e.clipboardData;
  if (!cd) return;
  e.preventDefault();
  const files = [...cd.files].filter(f => f.type.startsWith('image/'));
  pasteData(cd.getData('text/html'), cd.getData('text/plain'), files);
}
function pasteData(html, text, files = []) {
  const own = Img.isOwnHTML(html);
  // a picture copied from a browser / another app: use the picture file rather than its (remote) <img> markup
  const onlyImg = html && !own && /<img/i.test(html) && !html.replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '');
  if (files.length && (!html || onlyImg)) { if (Img.selected()) Img.deselect(); Img.insertFiles(files); return; }
  const plain = E._plainPaste || E.mode === 'suggest';
  E._plainPaste = false;
  if (html && !plain) {
    const clean = sanitize(html, { keepClasses: own });
    if (clean.trim()) { Img.pasteHTML(clean); return; }
  }
  if (text) { if (Img.selected()) Img.pasteHTML(esc(text)); else E.insertPlain(text); }
}
// "Tempel" from a menu: read the system clipboard (text, HTML or a picture); falls back to the last copied picture.
E.pasteFromMenu = async () => {
  if (!E.canEdit()) return;
  try {
    const items = await navigator.clipboard.read();
    let html = '', text = '';
    const files = [];
    for (const it of items) {
      for (const t of it.types) {
        if (t === 'text/html' && !html) html = await (await it.getType(t)).text();
        else if (t === 'text/plain' && !text) text = await (await it.getType(t)).text();
        else if (t.startsWith('image/')) { const b = await it.getType(t); files.push(new File([b], 'Gambar.' + (t.split('/')[1] || 'png'), { type: t })); }
      }
    }
    if (html || text || files.length) { E.restoreSel(); pasteData(html, text, files); return; }
  } catch { }
  if (E.imgClip) { E.restoreSel(); Img.pasteHTML(sanitize(E.imgClip, { keepClasses: true })); return; }
  try { const t = await navigator.clipboard.readText(); if (t) { E.restoreSel(); E.insertText(t); return; } } catch { }
  toast(`Gunakan ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}+V untuk menempel`);
};
function onDrop(e) {
  if (!E.canEdit()) { e.preventDefault(); return; }
  const files = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  if (pos) { const s = getSelection(); s.removeAllRanges(); s.addRange(pos); E.lastRange = pos.cloneRange(); E.lastEd = E.body; }
  Img.insertFiles(files);
}
function onClick(e) {
  const t = e.target;
  const li = t.closest?.('ul.checklist > li');
  if (li && E.body.contains(li) && e.clientX < li.getBoundingClientRect().left + 1 && E.mode !== 'view') {
    e.preventDefault();
    H.before();
    li.dataset.checked = li.dataset.checked === 'true' ? 'false' : 'true';
    E.changed();
    return;
  }
  if (E._imgDown) { E._imgDown = false; return; }
  if (t.tagName === 'IMG' && E.body.contains(t)) { Img.select(t); return; }
  if (t.closest?.('.tbox')) { if (Img.selected()) Img.deselect(); return; }
  const fl = Img.hitFloat(e);   // tap on a picture behind the text (touch screens: no mousedown drag)
  if (fl) { Img.select(fl); return; }
  if (Img.selected()) Img.deselect();
  const a = t.closest('a');
  const toc = t.closest('.toc');
  if (a && (toc || e.metaKey || e.ctrlKey || E.mode === 'view')) {
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) L.goTo(href); else if (href) window.open(href, '_blank', 'noopener');
    return;
  }
  if (toc && E.mode !== 'view') { openMenu({ x: e.clientX, y: e.clientY }, N.tocMenu(toc)); return; }
  const fn = t.closest('sup.fn');
  if (fn) { const ft = E.fg.querySelector(`.fn-text[data-fn="${fn.dataset.fn}"]`); if (ft) { ft.scrollIntoView({ block: 'center', behavior: 'smooth' }); ft.focus(); } return; }
  const chip = t.closest('.chip.date');
  if (chip) { N.dateChipPopover(chip); return; }
  const eq = t.closest('.eq');
  if (eq && E.mode !== 'view') { N.equationDialog(eq); return; }
  const c = t.closest('.cmt:not(.resolved)');
  const sg = t.closest('.sg');
  if (c) R.activate(c.dataset.c);
  else if (sg) R.activate(sg.dataset.s);
  else if (E.activeC && !E.draft) R.activate(null);
}
function onDblClick(e) {
  const img = e.target.closest?.('img') || Img.hitFloat(e);
  if (!img || !E.body.contains(img) || !E.canEdit()) return;
  e.preventDefault();
  Img.showMenu(img);   // double tap / double click on a picture = its edit menu (single tap only selects it)
}
function openImage(img) {
  if (!E.canEdit()) return;
  if (img.dataset.drawing) N.drawingDialog(img);
  else if (img.dataset.chart) N.chartDialog(img);
  else if (img.dataset.sig) Img.replaceSignature(img);
  else imageTool('crop', img);
}
function onImgDown(e) {
  if (e.button !== 0 || E.hfEditing) return;
  const t = e.target;
  if (t.closest?.('.tbox')) return;
  if ((e.shiftKey || e.metaKey) && Img.selected() && E.mode !== 'view') {   // Shift / ⌘ + klik = pilih banyak gambar
    const im = t.tagName === 'IMG' && E.body.contains(t) ? t : Img.hitFloat(e);
    if (im) { e.preventDefault(); e.stopPropagation(); E._imgDown = true; Img.toggleSel(im); return; }
  }
  const img = t.tagName === 'IMG' && Img.isFloat(t) ? t : t.tagName !== 'IMG' ? Img.hitFloat(e) : null;
  if (!img) return;
  E._imgDown = true;
  Img.startMove(e, img);
}
function alignItems(list) {
  const A = (k, label, ic) => ({ label, icon: ic, run: () => Img.align(k, list), enabled: () => E.canEdit() && list.filter(Img.isFloat).length >= (k[0] === 'd' ? 3 : 2) });
  return [A('l', 'Rata kiri', 'align_horizontal_left'), A('c', 'Rata tengah', 'align_horizontal_center'), A('r', 'Rata kanan', 'align_horizontal_right'),
    { sep: true }, A('t', 'Rata atas', 'align_vertical_top'), A('m', 'Rata tengah (vertikal)', 'align_vertical_center'), A('b', 'Rata bawah', 'align_vertical_bottom'),
    { sep: true }, A('dh', 'Sebarkan horizontal (jarak sama)', 'horizontal_distribute'), A('dv', 'Sebarkan vertikal (jarak sama)', 'vertical_distribute')];
}
E.imgAlignMenu = (e, list) => openMenu({ x: e.clientX, y: e.clientY }, alignItems(list));
// Right-click on a picture that is part of a Shift+click selection or a group.
function multiImageMenu(e, list) {
  const ed = E.canEdit(), n = list.length, lk = list.every(Img.isLocked), anyLk = list.some(Img.isLocked);
  const g0 = list[0].dataset.grp, grp = !!g0 && list.every(i => i.dataset.grp === g0), anyGrp = list.some(i => i.dataset.grp);
  openMenu({ x: e.clientX, y: e.clientY }, [
    { head: grp ? `Kelompok · ${n} gambar` : `${n} gambar dipilih` },
    grp ? { label: 'Pisahkan kelompok', icon: 'link_off', kbd: 'Mod+Alt+Shift+G', run: () => Img.ungroup(list), enabled: () => ed }
      : { label: 'Kelompokkan gambar', icon: 'group_work', kbd: 'Mod+Alt+G', desc: 'Jadi satu: diklik & dipindah bersamaan', run: () => Img.group(list), enabled: () => ed },
    anyGrp && !grp ? { label: 'Pisahkan semua kelompok', icon: 'link_off', run: () => Img.ungroup(list), enabled: () => ed } : null,
    lk ? { label: `Buka kunci ${n} gambar`, icon: 'lock_open', run: () => Img.setLock(false, list), enabled: () => ed }
      : { label: anyLk ? `Kunci semua (${n} gambar)` : `Kunci ${n} gambar`, icon: 'lock', desc: 'Tidak dapat dipindah atau diubah ukurannya', run: () => Img.setLock(true, list), enabled: () => ed },
    anyLk && !lk ? { label: 'Buka kunci semua', icon: 'lock_open', run: () => Img.setLock(false, list), enabled: () => ed } : null,
    { label: 'Ratakan & sebarkan', icon: 'align_horizontal_left', sub: () => alignItems(list), enabled: () => ed && !anyLk },
    { sep: true },
    { label: 'Potong', icon: 'content_cut', kbd: 'Mod+X', run: () => Img.copyImage(list[0], { cut: true }), enabled: () => ed && !anyLk },
    { label: 'Salin', icon: 'content_copy', kbd: 'Mod+C', run: () => Img.copyImage(list[0]) },
    { label: 'Duplikat', icon: 'library_add', run: () => Img.pasteHTML(sanitize(Img.clipFor(list[0]), { keepClasses: true })), enabled: () => ed },
    { sep: true },
    grp ? { label: 'Edit satu gambar di kelompok ini', icon: 'ads_click', desc: 'Atau ketuk 2x gambarnya', run: () => Img.showMenu(Img.hitFloat(e) && list.includes(Img.hitFloat(e)) ? Img.hitFloat(e) : list[0]) } : null,
    { label: 'Batal pilih', icon: 'deselect', kbd: 'Esc', run: () => Img.deselect() },
    { label: `Hapus ${n} gambar`, icon: 'delete', run: () => Img.removeSelected(), enabled: () => ed && !lk }]);
}
function imageMenu(e, img) {
  if (!Img.selectedAll().includes(img)) Img.select(img);
  const all = Img.selectedAll();
  if (all.length > 1 && all.includes(img)) return multiImageMenu(e, all);
  const ed = E.canEdit(), m = Img.modeOf(img), T = k => () => imageTool(k, img), lk = Img.isLocked(img), free = () => ed && !Img.isLocked(img);
  const mode = (k, label, ic) => ({ label, icon: ic, checked: () => Img.modeOf(img) === k, run: () => Img.setMode(k, img), enabled: free });
  const items = [
    lk ? { label: 'Buka kunci gambar', icon: 'lock_open', desc: 'Gambar dapat dipindah lagi', run: () => Img.setLock(false, [img]), enabled: () => ed }
      : { label: 'Kunci gambar', icon: 'lock', desc: 'Tidak dapat digerakkan / dipindahkan', run: () => Img.setLock(true, [img]), enabled: () => ed },
    img.dataset.grp ? { label: 'Pilih seluruh kelompok', icon: 'group_work', run: () => Img.select(img) } : null,
    img.dataset.grp ? { label: 'Keluarkan dari kelompok', icon: 'link_off', run: () => Img.ungroup([img]), enabled: () => ed } : null,
    { sep: true },
    { label: 'Potong', icon: 'content_cut', kbd: 'Mod+X', run: () => Img.copyImage(img, { cut: true }), enabled: free },
    { label: 'Salin', icon: 'content_copy', kbd: 'Mod+C', run: () => Img.copyImage(img) },
    { label: 'Tempel', icon: 'content_paste', kbd: 'Mod+V', run: () => E.pasteFromMenu(), enabled: () => ed },
    { label: 'Duplikat', icon: 'library_add', run: () => Img.pasteHTML(sanitize(Img.clipHTML(img), { keepClasses: true })), enabled: () => ed },
    { sep: true },
    { label: 'Unduh gambar', icon: 'download', desc: 'Simpan gambar ini sebagai file', run: () => Img.downloadImage(img) },
    img.dataset.orig ? { label: 'Unduh gambar asli', icon: 'file_download', desc: 'Sebelum dipangkas / diedit', run: () => Img.downloadImage(img, { original: true }) } : null,
    { sep: true }];
  if (ed) items.push(
    { head: 'Posisi gambar' },
    mode('front', 'Di atas teks (di depan teks)', 'flip_to_front'),
    mode('behind', 'Di bawah teks (di belakang teks)', 'flip_to_back'),
    { label: 'Paling bawah (di bawah semua gambar)', icon: 'vertical_align_bottom', run: () => Img.arrange('bottom', img) },
    { label: 'Paling atas (di atas semua gambar)', icon: 'vertical_align_top', run: () => Img.arrange('top', img) },
    mode('inline', 'Sejajar dengan teks', 'format_image_left'),
    { label: 'Bungkus teks & urutan', icon: 'wrap_text', sub: () => [
      mode('wrap-l', 'Bungkus teks — gambar di kiri', 'wrap_text'), mode('wrap-r', 'Bungkus teks — gambar di kanan', 'format_image_right'), mode('break', 'Pisahkan teks (atas & bawah)', 'align_horizontal_center'),
      { sep: true }, { label: 'Maju satu lapis', icon: 'arrow_upward', run: () => Img.arrange('up', img) }, { label: 'Mundur satu lapis', icon: 'arrow_downward', run: () => Img.arrange('down', img) }] },
    { sep: true },
    { label: 'Pilih gambar', icon: 'select', desc: 'Shift+klik gambar lain = pilih beberapa', run: () => { Img.deselect(); Img.select(img, { one: true }); } },
    { label: 'Pangkas (crop) & pilih area…', icon: 'crop', run: T('crop'), enabled: free },
    { label: 'Putar & balik', icon: 'rotate_right', enabled: free, sub: () => [
      { label: 'Putar 90° ke kanan', icon: 'rotate_right', run: () => Img.rotateBy(90, img) }, { label: 'Putar 90° ke kiri', icon: 'rotate_left', run: () => Img.rotateBy(-90, img) },
      { label: 'Putar 180°', icon: 'sync', run: () => Img.rotateBy(180, img) }, { label: 'Balik horizontal', icon: 'flip', run: () => Img.flip('h', img) }, { label: 'Balik vertikal', icon: 'flip', run: () => Img.flip('v', img) },
      { sep: true }, { label: 'Atur sudut…', icon: 'tune', run: T('format') }, { label: 'Atur ulang rotasi', icon: 'restart_alt', run: () => Img.resetRotation(img) }] },
    { label: 'Ukuran & zoom', icon: 'aspect_ratio', enabled: free, sub: () => [
      { label: 'Penuhi kertas', icon: 'fullscreen', run: () => Img.placeOnPage('fill', img) }, { label: 'Muat di kertas (rasio tetap)', icon: 'fit_screen', run: () => Img.placeOnPage('fit', img) },
      { label: 'Penuhi area margin', icon: 'crop_free', run: () => Img.placeOnPage('margins', img) }, { label: 'Lebar teks', icon: 'fit_width', run: () => Img.fitWidth() },
      { label: 'Ukuran asli', icon: 'photo_size_select_actual', run: () => Img.scaleBy((img.naturalWidth || img.offsetWidth) / img.offsetWidth, img) },
      { sep: true }, { label: 'Perbesar (zoom in) 125%', icon: 'zoom_in', run: () => Img.scaleBy(1.25, img) }, { label: 'Perkecil (zoom out) 80%', icon: 'zoom_out', run: () => Img.scaleBy(.8, img) }] },
    { label: 'Ukuran, posisi & rotasi…', icon: 'photo_size_select_large', run: T('format'), enabled: free },
    { sep: true },
    { label: 'Hapus latar belakang…', icon: 'ink_eraser', desc: 'Tanda tangan, stempel, logo', run: T('bg') },
    { label: 'Tingkatkan gambar…', icon: 'auto_fix_high', desc: 'Kontras, scan, fotokopi', run: T('enhance') },
    img.dataset.orig ? { label: 'Kembalikan gambar asli', icon: 'restore', run: () => Img.restoreOriginal(img) } : null,
    { sep: true },
    { label: 'Teks alternatif…', icon: 'short_text', run: () => Img.altText() },
    { label: 'Ganti gambar…', icon: 'swap_horiz', run: async () => { const { pickFile } = await import('./ui.js'); const [f] = await pickFile('image/*'); Img.replaceSelected(f); } },
    { label: 'Hapus gambar', icon: 'delete', run: () => Img.removeSelected(), enabled: free });
  openMenu({ x: e.clientX, y: e.clientY }, items);
}
function onContext(e) {
  if (e.shiftKey) return;
  e.preventDefault();
  const t = e.target;
  const img = t.tagName === 'IMG' ? t : Img.hitFloat(e);
  if (img && E.body.contains(img)) { imageMenu(e, img); return; }
  const under = Img.floatsAt(e.clientX, e.clientY).filter(i => i.dataset.wrap === 'behind');
  const inTbl = !!t.closest('td,th');
  const items = [item('cut'), item('copy'), item('paste'), item('pasteplain'), { sep: true }, item('delete'), { sep: true }, item('comment'), item('link')];
  if (under.length) items.push({ sep: true }, { label: 'Pilih gambar di belakang teks', icon: 'flip_to_back', run: () => Img.select(under[under.length - 1]) });
  if (inTbl) items.push({ sep: true }, ...tableItems().slice(0, 9), { label: 'Opsi tabel lainnya', icon: 'table', sub: tableItems });
  if (F.inTag('ol')) items.push({ sep: true }, item('restartnum'));
  items.push({ sep: true }, item('clearfmt'), { label: 'Pilih semua teks yang sama format', icon: 'select_all', run: () => run('selectall') });
  openMenu({ x: e.clientX, y: e.clientY }, items);
}
let atOpen = false;
function atMenu() {
  const rect = L.caretRect();
  const pick = fn => () => {
    E.restoreSel();
    const s = getSelection();
    s.modify('extend', 'backward', 'character');
    if (s.toString() === '@') document.execCommand('delete'); else s.collapseToEnd();
    E.lastRange = E.range()?.cloneRange();
    fn();
  };
  atOpen = true;
  openMenu({ x: rect.left, y: rect.bottom + 4 }, [
    { head: 'Sisipkan' },
    { label: 'Tanggal', icon: 'calendar_month', run: pick(() => N.insertDateChip()) },
    { label: 'Tabel 3 × 3', icon: 'table', run: pick(() => T.insertTable(3, 3)) },
    { label: 'Checklist', icon: 'checklist', run: pick(() => F.toggleList('check')) },
    { label: 'Gambar', icon: 'image', run: pick(() => run('img-upload')) },
    { label: 'Tanda tangan', icon: 'signature', run: pick(() => run('signature')) },
    { label: 'Persamaan', icon: 'function', run: pick(() => N.equationDialog()) },
    { label: 'Daftar isi', icon: 'toc', run: pick(() => N.insertToc('numbers')) },
    { label: 'Catatan kaki', icon: 'format_list_numbered', run: pick(() => N.insertFootnote()) },
    { label: 'Pemisah halaman', icon: 'insert_page_break', run: pick(() => N.pageBreak()) },
    { label: 'Garis horizontal', icon: 'horizontal_rule', run: pick(() => N.hRule()) },
  ], { focus: false, onClose: () => { atOpen = false; } });
}

/* ---------------- Global events ---------------- */
let uiPending = false;
function onSelChange() {
  if (E.dead) return;
  const s = getSelection();
  if (!s.rangeCount) return;
  const n = s.anchorNode;
  const el = n && (n.nodeType === 1 ? n : n.parentElement);
  const ed = el?.closest?.('[contenteditable="true"]');
  if (!ed || !E.root.contains(ed)) return;
  E.lastRange = s.getRangeAt(0).cloneRange();
  E.lastEd = ed;
  if (uiPending) return;
  uiPending = true;
  requestAnimationFrame(() => {
    uiPending = false;
    if (E.dead) return;
    const img = Img.selected();
    if (img) { const r = E.range(); if (!r || !(r.startContainer === img.parentNode && r.endOffset - r.startOffset === 1)) Img.deselect(); }
    updateToolbar();
    if (E.geo?.mixed) drawRuler();
    L.updateChip();
    T.highlightCells();
    updateMarkers();
    updateStatus();
  });
}
function onGlobalKey(e) {
  if (E.dead || dialogOpen() || menuOpen()) return;
  if (e.key === 'Escape') {
    if (E.paint) { F.endPaint(); return; }
    if (findOpen()) { closeFind(); return; }
    if (E.hfEditing) { exitHF(); return; }
    if (E.root.classList.contains('focus')) { E.toggleFocus(false); return; }
    if (Img.selected()) { Img.deselect(); return; }
    if (E.previewing) { P.exitPreview(); return; }
  }
  if (e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey && (e.code === 'KeyR' || /^r$/i.test(e.key))) return;   // ⌘⇧R = muat ulang paksa browser
  const k = keyOf(e);
  const id = KBD.get(k);
  if (!id) return;
  const c = CMD[id];
  const tgt = e.target;
  const inField = tgt.matches?.('input, textarea, select');
  const inEditable = tgt.isContentEditable && E.root.contains(tgt);
  if (inField && !c.global) return;
  if (!inField && !inEditable && !c.global && !E.root.contains(tgt) && tgt !== document.body) return;
  if (inEditable && tgt !== E.body && (id === 'undo' || id === 'redo')) return;
  e.preventDefault();
  e.stopPropagation();
  run(id);
}
let scrollPending = false;
function onScroll() {
  if (scrollPending) return;
  scrollPending = true;
  requestAnimationFrame(() => {
    scrollPending = false;
    P.markCurrent();
    Img.position();
    L.hideChip();
    if (!E.range() || !caretPage()) updateStatus();
  });
}
const onResize = debounce(() => { if (E.dead) return; layoutToolbar(); if (E.doc.page.pageless) E.paginateNow(); E.layout(); }, 80);


/* ---------------- Clicks on a page: the caret (and a paste) goes to the page that was clicked ---------------- */
// Puts the caret on page pg as near as possible to the point (cx, cy): in the block under / above the point, else the
// first block of the page. An empty last page (after a page break) gets a paragraph to type in.
E.caretToPage = (pg, cx, cy) => {
  if (!E.canEdit() || !E.geo?.pages?.[pg]) return false;
  const units = [];
  for (const [el, p] of E.pageOf) if (p === pg && el.isConnected && el.tagName !== 'HR' && !el.closest('[contenteditable="false"]')) units.push(el);
  let range = null;
  if (!units.length) {
    const last = E.body.lastElementChild;
    if (pg !== E.pageCount - 1 || !last?.matches('hr.pb')) return false;
    H.before();
    const p = document.createElement('p'); p.innerHTML = '<br>';
    E.body.append(p);
    E.paginateNow();
    range = document.createRange(); range.setStart(p, 0); range.collapse(true);
    E.changed();
  } else {
    let t = units[0];
    for (const u of units) if (u.getBoundingClientRect().top <= cy) t = u;
    const r = t.getBoundingClientRect();
    const x = Math.max(r.left + 2, Math.min(r.right - 2, cx)), y = Math.max(r.top + 2, Math.min(r.bottom - 3, cy));
    range = document.caretRangeFromPoint?.(x, y) || null;
    const n = range?.startContainer, el = n && (n.nodeType === 1 ? n : n.parentElement);
    if (!range || !t.contains(n) || el?.tagName === 'IMG' || el?.closest('[contenteditable="false"]')) {
      range = document.createRange();
      const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT, { acceptNode: x => x.data.trim() ? 1 : 3 });
      let first = null, lastT = null;
      for (let x = w.nextNode(); x; x = w.nextNode()) { first ||= x; lastT = x; }
      if (cy > r.bottom && lastT) range.setStart(lastT, lastT.data.length);
      else if (first) range.setStart(first, 0);
      else range.setStart(t.querySelector('li, td, th, p') || t, 0);
      range.collapse(true);
    }
  }
  E.body.focus({ preventScroll: true });
  const s = getSelection(); s.removeAllRanges(); s.addRange(range);
  E.lastRange = range.cloneRange(); E.lastEd = E.body;
  return true;
};
let downAt = null;
// mousedown (capture) anywhere on the pages: remember the page and spot that was clicked. A click that would not put
// the caret on that page — the header/footer zone, the paper outside the text, the gap between pages, an empty last
// page, or (pages side by side) any empty part of a page — puts it there ourselves.
function onPagesDown(e) {
  downAt = null;
  if (e.button !== 0 || E.dead || !E.geo || E.geo.pageless) return;
  const sp = clientToPage(e.clientX, e.clientY);
  E.clickSpot = { pg: sp.pg, x: sp.x, y: sp.y, live: true };
  const t = e.target;
  if (E.hfEditing || t.tagName === 'IMG' || t.closest?.('.img-frame, .img-multi, .fnotes, .hf.editing, .tbox')) return;
  if (!E.canEdit() || e.shiftKey || e.detail > 1) return;
  const grid = E.geo.cols > 1;
  const dead = !E.body.contains(t) || (grid && (t === E.body || (t.parentElement === E.body && /^(UL|OL)$/.test(t.tagName))));
  if (dead) {
    if (Img.hitFloat?.(e)) return;
    e.preventDefault();
    if (Img.selected()) Img.deselect();
    E.caretToPage(sp.pg, e.clientX, e.clientY);
    return;
  }
  downAt = { x: e.clientX, y: e.clientY, pg: sp.pg };
}
// After an ordinary click on the text side of a page, the browser may still put the caret on the next / previous page
// (a click in the white space at the bottom of a page lands in the margin of the first block of the next page).
function onPagesUp(e) {
  const d = downAt; downAt = null;
  if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
  setTimeout(() => {
    if (E.dead || E._imgDown || Img.selected()) return;
    const r = E.range();
    if (!r || !r.collapsed || !E.body.contains(r.startContainer)) return;
    if (caretPage() !== d.pg) E.caretToPage(d.pg, d.x, d.y);
  }, 0);
}

/* ---------------- Where you were: kept across a reload of the tab ---------------- */
const VKEY = 'adocs.view.';
function saveView() {
  if (!E.doc || E.dead || !E.geo || E._restoring) return;
  try {
    const c = E.canvas, cr = c.getBoundingClientRect(), pr = E.pages.getBoundingClientRect(), z = E.zoom;
    const sp = clientToPage(cr.left + c.clientWidth / 2, cr.top + hdrPx() + 1);
    const v = pageVis(sp.pg);
    const Y = (cr.top + hdrPx() + 1 - pr.top) / z;
    sessionStorage.setItem(VKEY + E.doc.id, JSON.stringify({ pg: sp.pg, oy: Y - v.y, sl: c.scrollLeft, sel: selPath(), t: Date.now() }));
  } catch { }
}
const saveViewSoon = debounce(saveView, 250);
function restoreView() {
  let v = null;
  try { v = JSON.parse(sessionStorage.getItem(VKEY + E.doc.id) || 'null'); } catch { }
  if (!v || Date.now() - v.t > 12 * 3600e3) return false;
  const go = () => {
    if (E.dead || !E._restoring || !E.geo?.pages?.length) return;
    const c = E.canvas, cr = c.getBoundingClientRect(), pr = E.pages.getBoundingClientRect(), z = E.zoom;
    const p = pageVis(Math.min(v.pg, E.geo.pages.length - 1));
    c.scrollTop += pr.top + (p.y + v.oy) * z - (cr.top + hdrPx() + 1);
    if (v.sl) c.scrollLeft = v.sl;
  };
  E._restoring = true;
  if (v.sel && E.mode !== 'view') setSelPath(v.sel);
  go();
  requestAnimationFrame(go);
  document.fonts?.ready.then(() => requestAnimationFrame(go));
  const stop = () => { E._restoring = false; ['wheel', 'keydown', 'pointerdown', 'touchstart'].forEach(k => removeEventListener(k, stop, true)); };
  ['wheel', 'keydown', 'pointerdown', 'touchstart'].forEach(k => addEventListener(k, stop, true));
  setTimeout(() => { if (E._restoring) { go(); stop(); } }, 2500);
  return true;
}

/* ---------------- The same document changed on another device / tab (Portal AMATU sync) ---------------- */
// The open document takes the other copy in place — merged paragraph by paragraph with what was typed here — instead
// of the page reloading (which threw you back to the first page).
const SYNC_KEYS = ['title', 'page', 'styles', 'footnotes', 'comments', 'drawings', 'charts', 'citations', 'citeStyle', 'lang'];
const jclone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
function docState(html, d = E.doc) { const o = { html: html ?? '' }; for (const k of SYNC_KEYS) o[k] = jclone(d[k]); return o; }
let remoteT = 0, remoteBusy = false;
async function onRemote(e) {
  const keys = e.detail?.keys || [];
  if (!keys.includes('db:amatu-docs') || !E.doc || E.dead) return;
  clearTimeout(remoteT);
  if (remoteBusy || E.previewing || E.hfEditing || E.hist.grp || dialogOpen() || document.activeElement === E.ui.title) { remoteT = setTimeout(() => onRemote(e), 1200); return; }
  remoteBusy = true;
  try {
    const doc = E.doc, d = await Store.get(doc.id);
    if (!d || E.dead || E.doc !== doc || !E._base) return;
    const theirs = docState(d.html, d);
    if (eq(theirs, E._base)) return;                       // only listing data changed (opened, star…)
    const mine = docState(E.serialize());
    const local = E.dirty || !eq(mine, E._base);
    const x = local ? mergeDocs(E._base, mine, theirs) : theirs;
    doc.assets = { ...(d.assets || {}), ...doc.assets };
    applyState(x);
    E._base = theirs; E._baseMod = d.modified;
    if (local && !eq(x, theirs)) E.changed();
    else { E.dirty = false; doc.modified = d.modified; setSaveState('saved'); }
  } catch (err) { console.warn('[docs] sinkron', err); }
  finally { remoteBusy = false; }
}
function applyState(x) {
  const c = E.canvas, st = c.scrollTop, sl = c.scrollLeft, d = E.doc;
  for (const k of SYNC_KEYS) if (x[k] !== undefined) d[k] = jclone(x[k]);
  normalizeDoc(d);
  if (document.activeElement !== E.ui.title) E.ui.title.value = d.title;
  document.title = d.title + ' - Amatu Docs';
  if ((x.html || '') !== E.serialize()) {
    const s = H.snap();
    H.push(s);
    Img.deselect();
    E.body.innerHTML = E.hydrate(x.html);
    if (document.activeElement === E.body) setSelPath(s.sel);
    N.renderEquations();
  }
  E.applyDocStyles();
  R.renderCards();
  E.layout();
  c.scrollTop = st; c.scrollLeft = sl;
  updateToolbar(); updateStatus();
}

function bind() {
  const b = E.body;
  listen(b, 'beforeinput', onBeforeInput);
  listen(b, 'input', onInput);
  listen(b, 'keydown', onKeyDown);
  listen(b, 'paste', onPaste);
  listen(b, 'copy', onCopy);
  listen(b, 'cut', onCopy);
  listen(document, 'copy', onImgClip, true);
  listen(document, 'cut', onImgClip, true);
  listen(document, 'paste', onDocPaste);
  listen(b, 'drop', onDrop);
  listen(b, 'click', onClick);
  listen(b, 'dblclick', onDblClick);
  listen(b, 'contextmenu', onContext);
  listen(b, 'mousedown', () => { E.pendingSize = null; });
  listen(b, 'mousedown', onImgDown, true);
  TB.bind(listen);
  listen(E.pages, 'pointerdown', Img.noteTap, true);
  listen(E.pages, 'mousedown', onPagesDown, true);
  listen(E.pages, 'mouseup', onPagesUp, true);
  listen(window, 'amatu:change', onRemote);
  listen(b, 'dragstart', e => { if (e.target.tagName === 'IMG' && Img.isFloat(e.target)) e.preventDefault(); });
  // Trackpad pinch (Chrome/Edge/Firefox send it as Ctrl+wheel) or Ctrl/⌘+scroll = zoom the paper around the pointer;
  // over a selected picture it zooms that picture instead. Safari sends gesture* events.
  let pinch = null;
  const pinchFlush = () => { const q = pinch; pinch = null; if (q) E.zoomAt(E.zoom * q.k, q.x, q.y); };
  listen(E.canvas, 'wheel', e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const img = Img.selected();
    if (img) { const r = img.getBoundingClientRect(); if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { Img.onWheel(e); return; } }
    e.preventDefault();
    const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const k = Math.exp(-Math.max(-60, Math.min(60, d)) * (e.ctrlKey && !e.metaKey && Math.abs(d) < 50 ? .012 : .004));
    if (!pinch) { pinch = { k: 1 }; requestAnimationFrame(pinchFlush); }
    pinch.k *= k; pinch.x = e.clientX; pinch.y = e.clientY;
  }, { passive: false });
  let gz = 0;
  listen(E.canvas, 'gesturestart', e => { e.preventDefault(); gz = E.zoom; }, { passive: false });
  let gp = null;
  listen(E.canvas, 'gesturechange', e => { e.preventDefault(); if (!gz) gz = E.zoom; if (!gp) requestAnimationFrame(() => { const q = gp; gp = null; if (q) E.zoomAt(q.z, q.x, q.y); }); gp = { z: gz * e.scale, x: e.clientX, y: e.clientY }; }, { passive: false });
  listen(E.canvas, 'gestureend', e => { e.preventDefault(); gz = 0; }, { passive: false });
  listen(b, 'mouseup', () => { if (E.paint) setTimeout(() => F.applyPaint(), 0); });
  listen(b, 'load', e => { if (e.target.tagName === 'IMG') E.paginate(); }, true);
  listen(E.fg, 'dblclick', e => { const r = e.target.closest('.hf'); if (r && E.canEdit()) enterHF(r.dataset.kind, +r.dataset.p); });
  listen(E.fg, 'click', e => { const r = e.target.closest('.hf'); if (r && !r.classList.contains('editing') && E.canEdit() && !r.querySelector('.hf-in').textContent.trim() && e.detail === 1) { r.title = 'Klik dua kali untuk mengedit'; } });
  N.bindFootnotes();
  T.initResize();
  listen(document, 'selectionchange', onSelChange);
  listen(document, 'keydown', onGlobalKey, true);
  listen(window, 'resize', onResize);
  listen(E.canvas, 'scroll', onScroll, { passive: true });
  listen(E.canvas, 'scroll', saveViewSoon, { passive: true });
  listen(document, 'selectionchange', saveViewSoon);
  listen(document, 'visibilitychange', () => { if (document.hidden) { saveView(); if (E.dirty) E.save(); } });
  listen(window, 'pagehide', () => { saveView(); if (E.dirty) E.save(); });
  const t = E.ui.title;
  listen(t, 'input', () => { E.doc.title = t.value; document.title = (t.value || 'Dokumen tanpa judul') + ' - Amatu Docs'; E.dirty = true; setSaveState('saving'); saveSoon(); E.paginate(); });
  listen(t, 'keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); if (!t.value.trim()) { t.value = 'Dokumen tanpa judul'; E.doc.title = t.value; } E.restoreSel(); } });
  listen(t, 'blur', () => { if (!t.value.trim()) { t.value = 'Dokumen tanpa judul'; E.doc.title = t.value; E.changed(); } });
  listen(t, 'focus', () => requestAnimationFrame(() => t.select()));
}

/* ---------------- Open / close ---------------- */
export async function openEditor(root, id, app) {
  let doc = await Store.get(id);
  if (!doc) {
    // listing entry here, body not yet: it is on its way from the account, never treat that as deleted
    const meta = await Store.meta(id);
    if (!meta) { toast('Dokumen tidak ditemukan atau sudah dihapus'); location.replace('#/'); return null; }
    const r = await waitForBody(root, id, meta);
    if (r && r.startsWith('copy:')) { location.replace('#/d/' + r.slice(5)); return null; }
    if (r !== 'ready' || location.hash.replace(/\?.*$/, '') !== '#/d/' + id) { if (!r) location.replace('#/'); return null; }
    doc = await Store.get(id);
    if (!doc) { location.replace('#/'); return null; }
  }
  if (doc.lock && !Lock.isOpen(doc)) {
    if (!(await Lock.gate(root, doc))) { location.replace('#/'); return null; }
  }
  if (/\?l=/.test(location.hash)) history.replaceState(null, '', '#/d/' + id);
  normalizeDoc(doc);
  Object.assign(E, { doc, dead: false, mode: doc.trashed ? 'view' : 'edit', previewing: null, draft: null, activeC: null, paint: null, pendingSize: null, lastRange: null, lastEd: null, hfEditing: null, selImg: null, dirty: false, lastVersion: null, left: null, right: null, app, _wc: null, printing: false });
  E.assets = new Map();
  E.view = { ruler: Prefs.ruler, outline: false, left: null, np: false, panel: null, cmtFits: true };
  E.zoom = 1;
  E.cols = doc.page?.pageless ? 1 : Math.max(1, Math.min(12, +Prefs.cols || 1));
  E.lastMany = +Prefs.lastMany || 4;
  E.clickSpot = null; E._restoring = false;
  E.zoomFit = innerWidth < 900 || E.cols > 1;
  const el = buildEditor();
  root.replaceChildren(el);
  E.root.dataset.mode = E.mode;
  E.ui.title.value = doc.title;
  document.title = doc.title + ' - Amatu Docs';
  E.body.lang = doc.lang === 'en' ? 'en' : 'id';
  E.body.innerHTML = E.hydrate(doc.html);
  E._base = docState(doc.html, doc); E._baseMod = doc.modified;
  if (E.mode === 'view') E.body.contentEditable = 'false';
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {}
  normalizeBody();
  H.reset();
  E.applyDocStyles();
  ensureFontsIn(doc.html);
  bind();
  initRuler();
  layoutToolbar();
  E.applyView();
  { const lk = Prefs.left ?? (Prefs.outline ? 'outline' : ''); if (lk === 'pages' || lk === 'outline') P.setLeft(lk); }
  N.renderEquations();
  if (doc.citations.length) P.updateCitations();
  document.fonts?.ready.then(() => { if (!E.dead) { layoutToolbar(); E.paginateNow(); E.layout(); } });
  document.fonts?.load?.('20px "Material Symbols Outlined"').then(() => { if (!E.dead) { layoutToolbar(); E.layout(); } });
  E._wc = countText(E.body.innerText || '');
  updateToolbar(); updateStatus(); R.renderCards();
  Store.patch(id, { opened: Date.now() });
  if (doc.trashed) toast('Dokumen ini ada di sampah. Pulihkan dari beranda untuk mengeditnya.');
  requestAnimationFrame(() => {
    if (E.mode !== 'view') {
      E.body.focus({ preventScroll: true });
      const first = E.body.querySelector('p, h1, h2, h3, li, td');
      if (first) { const r = document.createRange(); r.setStart(first, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
    E.layout();
    restoreView();   // back where you were when this tab reloaded
  });
  return {
    async destroy() {
      exitHF();
      if (E.previewing) P.exitPreview();
      if (E.dirty) await E.save();
      E.dead = true;
      off.splice(0).forEach(f => f());
      closeMenus(0);
      Img.deselect(); L.hideChip();
      if (findOpen()) closeFind();
      for (const u of E.assets.values()) URL.revokeObjectURL(u);
      E.assets.clear();
      E.doc = null;
      document.documentElement.style.removeProperty('--hdr-h');
    },
  };
}
export { esc, h, me, savePrefs };
