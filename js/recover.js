// A document whose listing entry is here but whose body is not (yet). The two are separate records and reach a device
// separately through the Portal AMATU sync, so this is "still on its way", never "deleted": the page waits for the body,
// asks the account for it again, and opens the document as soon as it is here. Nothing is ever removed from here.
import { h, icon, fmtFull } from './ui.js';
import { Store } from './store.js';
import { newDoc } from './docmodel.js';

// Resolves 'ready' when the body arrived, 'copy:<id>' when the user restored a version as a new document, null for back.
export function waitForBody(root, id, meta) {
  return new Promise(resolve => {
    const A = window.AMATU;
    const synced = !!(A && A.sess && A.sess() && !(A.guest && A.guest()));
    const st = h('div', { class: 'small muted', role: 'status' });
    const extra = h('div', { class: 'lk-btns', style: { flexWrap: 'wrap', justifyContent: 'center' } });
    let done = false, poll = 0, tries = 0;
    const finish = v => {
      if (done) return;
      done = true;
      clearInterval(poll);
      removeEventListener('amatu:change', onSync);
      removeEventListener('hashchange', onHash);
      off();
      resolve(v);
    };
    const check = async () => {
      if (done) return;
      try { const { body } = await Store.parts(id); if (body) finish('ready'); } catch { }
    };
    const onHash = () => finish('moved');
    addEventListener('hashchange', onHash);
    const onSync = e => { if ((e.detail?.keys || []).includes('db:amatu-docs')) check(); };
    const off = Store.onChange(m => { if (m?.id === id) check(); });
    addEventListener('amatu:change', onSync);

    const ask = async () => {
      if (!synced) { st.textContent = 'Isi dokumen ini tidak ada di perangkat ini.'; return; }
      st.textContent = 'Mengambil isi dokumen dari akun AMATU…';
      try { await (A.repair ? A.repair() : A.pull()); } catch (e) { st.textContent = e?.code === 'net' || !navigator.onLine ? 'Tidak ada koneksi. Isi dokumen diambil begitu online.' : 'Belum berhasil, dicoba lagi otomatis…'; }
      await check();
      if (!done && ++tries >= 2) st.textContent = 'Isi dokumen masih diunduh dari akun. Halaman ini terbuka sendiri begitu isinya tiba.';
    };
    let ticks = 0, asking = false;
    poll = setInterval(() => {      // look every 2 s, ask the account again every 20 s
      check();
      if (synced && !asking && ++ticks % 10 === 0) { asking = true; ask().finally(() => { asking = false; }); }
    }, 2000);

    // A locked document never comes back without its password, so versions are offered only for unlocked ones, and
    // only as a new copy: the real body may still arrive, and nothing here may overwrite it.
    if (!meta.locked) Store.versions.list(id).then(vs => {
      const v = vs[0];
      if (!v || done) return;
      extra.append(h('button', { class: 'btn btn-tonal', onclick: async () => {
        const d = newDoc({ title: (meta.title || 'Dokumen') + ' (dari versi ' + fmtFull(v.time) + ')', html: v.html, page: v.page, styles: v.styles, footnotes: v.footnotes });
        await Store.put(d);
        finish('copy:' + d.id);
      } }, icon('history'), 'Buka salinan dari versi terakhir'));
    }).catch(() => { });

    document.title = (meta.title || 'Dokumen') + ' - Amatu Docs';
    root.replaceChildren(h('div', { class: 'lk-screen' }, h('div', { class: 'lk-card glass-strong' },
      h('div', { class: 'lk-ic' }, icon(synced ? 'cloud_download' : 'cloud_off', 'fill')),
      h('h2', null, meta.title || 'Dokumen'),
      h('p', { class: 'muted' }, synced ? 'Isi dokumen ini belum sampai di perangkat ini. Dokumen tidak hilang — tunggu sebentar.' : 'Daftar dokumen ada, tetapi isinya belum tersimpan di perangkat ini. Masuk ke Portal AMATU untuk mengambilnya dari akun Anda.'),
      st, extra,
      h('div', { class: 'lk-btns' }, h('button', { class: 'btn btn-ghost', onclick: () => finish(null) }, 'Kembali')))));
    check().then(() => { if (!done) ask(); });
  });
}
