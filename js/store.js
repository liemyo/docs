// IndexedDB persistence. "meta" holds light listing data; "docs" holds content; "versions" holds snapshots.

const DBN = 'amatu-docs';
let dbp = null;
const bc = 'BroadcastChannel' in self ? new BroadcastChannel('adocs') : null;
const listeners = new Set();
bc && (bc.onmessage = e => listeners.forEach(f => f(e.data)));

function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DBN, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('meta', { keyPath: 'id' });
      d.createObjectStore('docs', { keyPath: 'id' });
      d.createObjectStore('versions', { keyPath: 'vid' }).createIndex('doc', 'doc');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = t => new Promise((res, rej) => { t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); });
async function os(name, mode = 'readonly') { return (await open()).transaction(name, mode).objectStore(name); }

const META = ['id', 'title', 'created', 'modified', 'opened', 'starred', 'trashed', 'preview', 'words', 'page', 'styles'];
// The first blocks of the body, pictures left out: what the home screen draws as the card's page.
export function previewOf(html) {
  if (!html || typeof document === 'undefined') return '';
  const t = document.createElement('template');
  t.innerHTML = html;
  let out = '';
  for (const k of [...t.content.children].slice(0, 40)) { k.querySelectorAll('img').forEach(i => i.removeAttribute('src')); out += k.outerHTML; if (out.length > 16000) break; }
  return out;
}
// A locked document keeps no readable preview in the listing. A document written without one (template, import) gets
// it from its body, so its card never shows a blank page.
const metaOf = d => ({ ...Object.fromEntries(META.map(k => [k, d[k]])), ...(d.lock ? { preview: '', locked: true } : { locked: false, preview: d.preview || previewOf(d.html) }) });
const bodyOf = d => { const o = { ...d }; for (const k of META) if (k !== 'id' && k !== 'page' && k !== 'styles') delete o[k]; delete o.locked; return o; };
// Listing data rebuilt from a body whose own entry is missing.
const orphanMeta = b => {
  const now = Date.now();
  return { id: b.id, title: b.title || 'Dokumen dipulihkan', created: b.created || now, modified: b.modified || now, opened: b.opened || 0, starred: false, trashed: 0, preview: b.lock ? '' : previewOf(b.html), words: 0, page: b.page, styles: b.styles, locked: !!b.lock };
};
const notify = msg => { bc?.postMessage(msg); listeners.forEach(f => f(msg)); };

export const Store = {
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  // Listing entries. The listing row and the body are separate records (and travel separately between devices), so
  // either can be here before the other: an entry whose body has not arrived yet is marked `nobody` (shown as waiting,
  // never as gone), and a body without an entry is listed too instead of disappearing from the home screen.
  async list() {
    const d = await open();
    const t = d.transaction(['meta', 'docs']);
    const [metas, ids] = await Promise.all([req(t.objectStore('meta').getAll()), req(t.objectStore('docs').getAllKeys())]);
    const have = new Set(ids), seen = new Set();
    const out = metas.map(m => { seen.add(m.id); return have.has(m.id) ? m : { ...m, nobody: true }; });
    const lost = ids.filter(id => !seen.has(id));
    if (lost.length) {
      const t2 = d.transaction('docs');
      for (const b of await Promise.all(lost.map(id => req(t2.objectStore('docs').get(id))))) if (b) out.push({ ...orphanMeta(b), orphan: true });
    }
    return out;
  },
  async meta(id) { return req((await os('meta')).get(id)); },
  // { meta, body } as stored, either may be undefined.
  async parts(id) {
    const d = await open();
    const t = d.transaction(['meta', 'docs']);
    const [meta, body] = await Promise.all([req(t.objectStore('meta').get(id)), req(t.objectStore('docs').get(id))]);
    return { meta, body };
  },
  async get(id) {
    const { meta, body } = await this.parts(id);
    if (!body) return null;
    return { ...body, ...(meta || orphanMeta(body)) };
  },
  async put(doc) {
    const d = await open();
    const t = d.transaction(['meta', 'docs'], 'readwrite');
    t.objectStore('meta').put(metaOf(doc));
    t.objectStore('docs').put(bodyOf(doc));
    await done(t);
    notify({ t: 'put', id: doc.id });
  },
  async patch(id, patch) {
    const s = await os('meta', 'readwrite');
    const m = await req(s.get(id));
    if (!m) return;
    Object.assign(m, patch);
    await req(s.put(m));
    notify({ t: 'put', id });
  },
  async remove(id) {
    const d = await open();
    const t = d.transaction(['meta', 'docs', 'versions'], 'readwrite');
    t.objectStore('meta').delete(id);
    t.objectStore('docs').delete(id);
    const vs = t.objectStore('versions');
    const keys = await req(vs.index('doc').getAllKeys(id));
    keys.forEach(k => vs.delete(k));
    await done(t);
    notify({ t: 'del', id });
  },
  versions: {
    async list(doc) { return (await req((await os('versions')).index('doc').getAll(doc))).sort((a, b) => b.time - a.time); },
    async add(v) { await req((await os('versions', 'readwrite')).put(v)); },
    async del(vid) { await req((await os('versions', 'readwrite')).delete(vid)); },
    async rename(vid, name) { const s = await os('versions', 'readwrite'); const v = await req(s.get(vid)); if (v) { v.name = name; await req(s.put(v)); } },
  },
};
