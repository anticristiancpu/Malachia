/* ══════════════════════════════════════════════════════════════════════════
   Profili dei libri per il buon vicinato.

   Ogni libro diventa un insieme di "segni" pesati: soggetti SBN, categorie
   esterne, autori, curatori e traduttori, collana, serie, opera, tag, scaffali
   tematici in cui l'hai messo, etichette delle note, periodo di lettura,
   vecchia collocazione per epoca, autori collegati su Wikidata e parole del
   titolo e della trama. Due libri sono vicini quanto più condividono segni
   rari: condividere "Storia" dice poco, condividere "Astrologia - Iconografia"
   dice molto (peso IDF). La Dewey si confronta a parte, per prefisso.
   ══════════════════════════════════════════════════════════════════════════ */
const { chiaveNome, parole, senzaAccenti } = require('../services/testo');

// Peso di base di ciascun tipo di segno, prima del fattore di rarità.
// Si possono cambiare dalle impostazioni (chiave "vicinatoPesi").
const PESI_DEFAULT = {
  soggetto: 3.0,      // intestazione di soggetto SBN intera
  sogg_parte: 1.5,    // ciascun termine dell'intestazione ("Magia", "Rinascimento")
  esterno: 1.0,       // categorie di Google Books / Open Library
  autore: 3.0,
  curatore: 1.0,      // curatori e traduttori
  collana: 1.5,
  serie: 2.0,
  opera: 4.0,
  tag: 2.0,
  scaffale: 2.5,      // scaffali tematici in cui hai messo il libro
  nota: 1.0,          // etichette delle tue note
  lettura: 0.5,       // letti nello stesso mese
  epoca: 1.0,         // vecchia collocazione per periodo
  wikidata: 1.5,      // movimento, ambito, influenze dell'autore
  parola: 0.6,        // parole di titolo, sottotitolo e trama
  dewey: 1.5,         // somiglianza Dewey (a parte, non è un segno)
};

const json = v => { try { return JSON.parse(v || '[]') || []; } catch { return []; } };
const norm = s => senzaAccenti(String(s || '')).toLowerCase().replace(/\s+/g, ' ').trim();

function leggiPesi(db) {
  try {
    const r = db.prepare("SELECT value FROM settings WHERE key = 'vicinatoPesi'").get();
    return { ...PESI_DEFAULT, ...(r ? JSON.parse(r.value) : {}) };
  } catch { return { ...PESI_DEFAULT }; }
}

/* I libri che stanno su uno scaffale: cartacei, posseduti. */
const DOVE_FISICI = `b.status <> 'wishlist' AND COALESCE(b.item_type,'cartaceo') = 'cartaceo'
                     AND COALESCE(b.format,'') <> 'ebook'`;

function caricaLibri(db) {
  return db.prepare(`SELECT b.id, b.title, b.subtitle, b.synopsis, b.subjects, b.ext_subjects, b.dewey,
      b.dewey_label, b.collana, b.publisher, b.series_name, b.series_volume, b.work_id, b.tags, b.placement_id, b.year,
      b.pages, b.format, b.volumes_count, b.cover_local, b.cover_url, b.cover_palette, b.cover_variant,
      b.vic_section_id, b.vic_position, b.vic_pinned, b.vic_reason
      FROM books b WHERE ${DOVE_FISICI}`).all();
}

/* Costruisce i segni di ogni libro. Restituisce { profili, etichette }:
   profili: Map id → Map(segno → peso grezzo)
   etichette: Map segno → testo leggibile (per i nomi delle sezioni e i motivi) */
function costruisciProfili(db, libri, pesi) {
  const ids = new Set(libri.map(l => l.id));
  const profili = new Map(libri.map(l => [l.id, new Map()]));
  const etichette = new Map();
  const aggiungi = (id, segno, peso, etichetta) => {
    const p = profili.get(id);
    if (!p || !segno) return;
    p.set(segno, Math.max(p.get(segno) || 0, peso));
    if (etichetta && !etichette.has(segno)) etichette.set(segno, etichetta);
  };

  for (const l of libri) {
    for (const s of json(l.subjects)) {
      aggiungi(l.id, 'sg:' + norm(s), pesi.soggetto, s);
      for (const parte of String(s).split(/\s+-\s+|\s*;\s*/)) {
        const p = parte.trim();
        if (p.length > 2) aggiungi(l.id, 'sp:' + norm(p), pesi.sogg_parte, p);
      }
    }
    for (const s of json(l.ext_subjects)) {
      const t = String(s).trim();
      if (t.length > 2 && !/^(fiction|general|nonfiction|history)$/i.test(t)) aggiungi(l.id, 'ex:' + norm(t), pesi.esterno, t);
    }
    if (l.collana) aggiungi(l.id, 'co:' + norm(l.publisher) + '|' + norm(l.collana), pesi.collana,
      `${l.collana}${l.publisher ? ' (' + l.publisher + ')' : ''}`);
    if (l.series_name) aggiungi(l.id, 'se:' + norm(l.series_name), pesi.serie, l.series_name);
    if (l.work_id) aggiungi(l.id, 'op:' + l.work_id, pesi.opera, 'stessa opera');
    for (const t of json(l.tags)) aggiungi(l.id, 'tg:' + norm(t), pesi.tag, t);
    if (l.placement_id) {
      const parti = String(l.placement_id).split('/');
      if (parti.length >= 2) aggiungi(l.id, 'ep:' + parti.slice(0, 2).join('/'), pesi.epoca, null);
    }
    const testo = [l.title, l.subtitle, l.synopsis].filter(Boolean).join(' ');
    for (const w of new Set(parole(testo))) aggiungi(l.id, 'w:' + w, pesi.parola, null);
    // le parole del titolo danno anche un'etichetta leggibile alla radice
    for (const forma of String(l.title || '').split(/[^\p{L}\p{N}]+/u)) {
      const [r] = parole(forma);
      if (r && !etichette.has('w:' + r) && forma.length > 3) {
        etichette.set('w:' + r, forma.charAt(0).toUpperCase() + forma.slice(1).toLowerCase());
      }
    }
    // la voce Dewey non pesa sulla somiglianza (c'è il confronto per prefisso),
    // ma è un ottimo nome per una sezione
    if (l.dewey_label) etichette.set('dl:' + String(l.dewey).slice(0, 3), l.dewey_label.split(/[.;]/)[0].trim());
  }

  // autori, curatori, traduttori
  for (const r of db.prepare(`SELECT ba.book_id, ba.role, a.id, a.name, a.wikidata_props
                                FROM book_authors ba JOIN authors a ON a.id = ba.author_id`).all()) {
    if (!ids.has(r.book_id)) continue;
    const k = chiaveNome(r.name) + '|' + norm(r.name).slice(0, 1);
    if (r.role === 'author') aggiungi(r.book_id, 'au:' + k, pesi.autore, r.name);
    else aggiungi(r.book_id, 'cu:' + k, pesi.curatore, r.name);
    // Wikidata: movimento, ambito, influenze
    for (const w of json(r.wikidata_props)) {
      if (w?.id) aggiungi(r.book_id, 'wd:' + w.id, pesi.wikidata, w.label || null);
    }
  }
  // scaffali tematici
  for (const r of db.prepare(`SELECT sb.book_id, s.id, s.name FROM shelf_books sb JOIN shelves s ON s.id = sb.shelf_id
                               WHERE COALESCE(s.kind,'tematico') = 'tematico'`).all()) {
    aggiungi(r.book_id, 'sc:' + r.id, pesi.scaffale, r.name);
  }
  // etichette delle note
  for (const r of db.prepare("SELECT book_id, tags FROM notes WHERE tags IS NOT NULL AND tags <> '[]'").all()) {
    for (const t of json(r.tags)) aggiungi(r.book_id, 'nt:' + norm(t), pesi.nota, t);
  }
  // letture concluse nello stesso mese
  for (const r of db.prepare("SELECT book_id, substr(date_end, 1, 7) AS mese FROM reading_history WHERE date_end IS NOT NULL").all()) {
    if (/^\d{4}-\d{2}$/.test(r.mese)) aggiungi(r.book_id, 'lt:' + r.mese, pesi.lettura, null);
  }
  return { profili, etichette };
}

/* Pesa i segni per rarità e normalizza i vettori. */
function vettori(profili) {
  const N = profili.size;
  const df = new Map();
  for (const p of profili.values()) for (const s of p.keys()) df.set(s, (df.get(s) || 0) + 1);
  const idf = new Map();
  for (const [s, n] of df) idf.set(s, n > 1 ? Math.log(N / n) : 0);
  const vett = new Map();
  for (const [id, p] of profili) {
    const v = new Map();
    let norma = 0;
    for (const [s, w] of p) {
      const x = w * (idf.get(s) || 0);
      if (x > 0) { v.set(s, x); norma += x * x; }
    }
    norma = Math.sqrt(norma) || 1;
    for (const [s, x] of v) v.set(s, x / norma);
    vett.set(id, v);
  }
  return { vett, df, idf };
}

/* Somiglianza Dewey per prefisso: stessa classe a tre cifre 0.6, ogni
   decimale in comune aggiunge, stessa decina 0.35, stessa centinaia 0.15. */
function simDewey(a, b) {
  if (!a || !b) return 0;
  const x = String(a).replace(/[^0-9]/g, ''), y = String(b).replace(/[^0-9]/g, '');
  if (x.length < 3 || y.length < 3) return 0;
  let c = 0;
  while (c < x.length && c < y.length && x[c] === y[c]) c++;
  if (c === 0) return 0;
  if (c === 1) return 0.15;
  if (c === 2) return 0.35;
  return Math.min(1, 0.6 + (c - 3) * 0.1);
}

module.exports = { PESI_DEFAULT, leggiPesi, caricaLibri, costruisciProfili, vettori, simDewey, DOVE_FISICI };
