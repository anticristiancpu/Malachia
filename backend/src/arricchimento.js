/* ══════════════════════════════════════════════════════════════════════════
   Completamento automatico dei dati mancanti.

   Per ogni libro si interrogano, in quest'ordine:
     1. SBN (scheda completa): soggetti, Dewey, collana, titolo dell'opera,
        lingua originale, altezza, pagine, editore, luogo, anno, ISBN;
     2. Google Books: trama, pagine, copertina, lingua, categorie;
     3. Open Library: copertina, pagine, soggetti in inglese.
   Si riempiono SOLO i campi vuoti: niente di quello che hai scritto viene
   sovrascritto. Ogni campo riempito finisce nel registro (enrich_log) con
   il valore precedente e la fonte, così un intero giro si può annullare.
   Il giro gira in sottofondo, un libro alla volta e con una pausa fra un
   libro e l'altro, per non farsi bloccare dai cataloghi.
   ══════════════════════════════════════════════════════════════════════════ */
const crypto = require('crypto');
const sbn = require('./services/sbn');
const google = require('./services/googleBooks');
const ol = require('./services/openLibrary');
const { normalizzaIsbn } = require('./services/isbn');

// Campi che il completamento sa riempire, con l'etichetta per l'interfaccia
const CAMPI = {
  subjects:          'Soggetti',
  dewey:             'Dewey',
  collana:           'Collana',
  uniform_title:     "Titolo dell'opera",
  synopsis:          'Trama',
  pages:             'Pagine',
  publisher:         'Editore',
  publisher_place:   'Luogo di edizione',
  year:              'Anno',
  isbn13:            'ISBN',
  language:          'Lingua',
  original_language: 'Lingua originale',
  cover_url:         'Copertina',
  height_cm:         'Altezza',
  ext_subjects:      'Categorie esterne',
};
const JSON_CAMPI = new Set(['subjects', 'ext_subjects']);
const PAUSA_MS = 1200;

function vuoto(v, campo) {
  if (v === null || v === undefined || v === '') return true;
  if (JSON_CAMPI.has(campo)) {
    try { return !JSON.parse(v || '[]').length; } catch { return true; }
  }
  if (campo === 'pages' || campo === 'year') return !Number(v);
  return false;
}

/* Raccoglie dalle fonti i valori per i campi richiesti. */
async function cerca(libro, campi) {
  const trovati = {};   // campo → { valore, fonte }
  const metti = (campo, valore, fonte) => {
    if (!campi.includes(campo) && !(campo === 'dewey_label' && campi.includes('dewey'))
        && !(campo === 'isbn10' && campi.includes('isbn13'))) return;
    if (trovati[campo] || valore === null || valore === undefined || valore === '') return;
    if (Array.isArray(valore) && !valore.length) return;
    trovati[campo] = { valore, fonte };
  };
  const isbn = normalizzaIsbn(libro.isbn13 || libro.isbn10);
  const autore = libro.primo_autore || '';
  const errori = [];

  // 1. SBN
  const vuoleSbn = ['subjects', 'dewey', 'collana', 'uniform_title', 'original_language', 'height_cm',
    'pages', 'publisher', 'publisher_place', 'year', 'isbn13', 'language'].some(c => campi.includes(c));
  if (vuoleSbn) {
    try {
      let d = null, stessaEdizione = true;
      if (libro.sbn_bid) d = await sbn.getDettaglio({ bid: libro.sbn_bid });
      if (!d && isbn) d = await sbn.getDettaglio({ isbn: isbn.isbn13 });
      if (!d && isbn?.isbn10) d = await sbn.getDettaglio({ isbn: isbn.isbn10 });
      if (!d && libro.title && autore) {
        d = await sbn.getDettaglio({ title: libro.title, author: autore });
        // trovata per titolo: può essere un'altra edizione della stessa opera.
        // È la stessa solo se anno ed editore coincidono con quelli noti.
        stessaEdizione = !!d && !!libro.year && d.year === libro.year
          && !!libro.publisher && (d.publisher || '').toLowerCase().includes(libro.publisher.toLowerCase().split(' ')[0]);
      }
      if (d) {
        if (stessaEdizione) trovati.sbn_bid = { valore: d.sbn_bid, fonte: 'sbn' };
        // dati dell'opera: valgono per qualunque edizione
        for (const k of ['subjects', 'dewey', 'dewey_label', 'uniform_title', 'original_language']) {
          metti(k, d[k], stessaEdizione ? 'sbn' : 'sbn (altra edizione)');
        }
        // dati dell'edizione: solo se è proprio quella
        if (stessaEdizione) {
          for (const k of ['collana', 'height_cm', 'pages', 'publisher', 'publisher_place', 'year',
            'isbn13', 'isbn10', 'language']) metti(k, d[k], 'sbn');
        }
      }
    } catch (e) { errori.push('SBN: ' + e.message); }
  }

  // 2. Google Books (solo per ISBN: per titolo i falsi positivi sono troppi)
  const vuoleGoogle = ['synopsis', 'pages', 'cover_url', 'language', 'ext_subjects', 'publisher', 'year']
    .some(c => campi.includes(c) && !trovati[c]);
  if (vuoleGoogle && isbn) {
    try {
      const g = await google.getByISBN(isbn.isbn13);
      if (g) {
        for (const k of ['synopsis', 'pages', 'cover_url', 'language', 'publisher', 'year']) metti(k, g[k], 'google');
        metti('ext_subjects', g.categories, 'google');
      }
    } catch (e) { errori.push('Google: ' + e.message); }
  }

  // 3. Open Library
  const vuoleOl = ['cover_url', 'pages', 'ext_subjects'].some(c => campi.includes(c) && !trovati[c]);
  if (vuoleOl && isbn) {
    try {
      const o = await ol.getByISBN(isbn.isbn13);
      if (o) {
        for (const k of ['cover_url', 'pages']) metti(k, o[k], 'open_library');
        metti('ext_subjects', o.categories, 'open_library');
      }
    } catch (e) { errori.push('Open Library: ' + e.message); }
  }
  return { trovati, errori };
}

function datiLibro(db, id) {
  return db.prepare(`SELECT b.*,
      (SELECT a.name FROM authors a JOIN book_authors ba ON a.id = ba.author_id
        WHERE ba.book_id = b.id AND ba.role = 'author' ORDER BY ba.display_order LIMIT 1) AS primo_autore
      FROM books b WHERE b.id = ?`).get(id);
}

/* Completa un libro. Scrive solo nei campi vuoti e registra ogni modifica. */
async function completaLibro(db, bookId, campi = Object.keys(CAMPI), runId = null) {
  const libro = datiLibro(db, bookId);
  if (!libro) return { ok: false, errore: 'Libro non trovato' };
  const daCercare = campi.filter(c => CAMPI[c] && vuoto(libro[c], c));
  const modifiche = [];
  let errori = [];
  if (daCercare.length) {
    const r = await cerca(libro, daCercare);
    errori = r.errori;
    const set = [], val = [];
    const log = db.prepare(`INSERT INTO enrich_log (book_id, field, old_value, new_value, source, run_id)
                            VALUES (?,?,?,?,?,?)`);
    const campiScritti = new Set([...daCercare,
      ...(daCercare.includes('dewey') ? ['dewey_label'] : []),
      ...(daCercare.includes('isbn13') ? ['isbn10'] : [])]);
    for (const [campo, { valore, fonte }] of Object.entries(r.trovati)) {
      if (campo === 'sbn_bid') {
        if (!libro.sbn_bid) { set.push('sbn_bid = ?'); val.push(valore); }
        continue;
      }
      if (!campiScritti.has(campo) || !vuoto(libro[campo], campo)) continue;
      const v = JSON_CAMPI.has(campo) ? JSON.stringify(valore) : valore;
      set.push(`${campo} = ?`); val.push(v);
      log.run(bookId, campo, libro[campo] ?? null, String(v), fonte, runId);
      modifiche.push({ campo, valore, fonte });
    }
    set.push("enriched_at = datetime('now')");
    db.prepare(`UPDATE books SET ${set.join(', ')} WHERE id = ?`).run(...val, bookId);
  }
  return { ok: true, modifiche, errori };
}

/* ── Il giro in sottofondo ─────────────────────────────────────────────── */
let giro = null;

function statoGiro() {
  if (!giro) return null;
  const { libri, ...resto } = giro;
  return resto;
}

function selezione(db, { campi, riprova = false, limite = 0, ids = null }) {
  const condizioni = campi.map(c => {
    if (JSON_CAMPI.has(c)) return `(b.${c} IS NULL OR b.${c} = '' OR b.${c} = '[]')`;
    if (c === 'pages' || c === 'year') return `(b.${c} IS NULL OR b.${c} = 0)`;
    return `(b.${c} IS NULL OR b.${c} = '')`;
  });
  let sql = `SELECT b.id FROM books b WHERE b.status <> 'wishlist'
             AND COALESCE(b.item_type,'cartaceo') <> 'opera' AND (${condizioni.join(' OR ')})`;
  const p = [];
  if (!riprova) sql += ' AND b.enriched_at IS NULL';
  if (Array.isArray(ids) && ids.length) { sql += ` AND b.id IN (${ids.map(() => '?').join(',')})`; p.push(...ids); }
  sql += ' ORDER BY b.added_at';
  if (limite > 0) { sql += ' LIMIT ?'; p.push(limite); }
  return db.prepare(sql).all(...p).map(r => r.id);
}

function avviaGiro(db, opzioni = {}) {
  if (giro?.in_corso) return { ok: false, errore: 'Un completamento è già in corso' };
  const campi = (opzioni.campi || Object.keys(CAMPI)).filter(c => CAMPI[c]);
  if (!campi.length) return { ok: false, errore: 'Nessun campo scelto' };
  const libri = selezione(db, { ...opzioni, campi });
  giro = {
    id: crypto.randomUUID(), in_corso: true, fermato: false, campi,
    totale: libri.length, fatti: 0, con_modifiche: 0, campi_riempiti: 0,
    per_campo: {}, errori: [], corrente: null,
    iniziato_at: new Date().toISOString(), finito_at: null, libri,
  };
  (async () => {
    for (const id of libri) {
      if (giro.fermato) break;
      const titolo = db.prepare('SELECT title FROM books WHERE id = ?').get(id)?.title;
      giro.corrente = titolo || id;
      try {
        const r = await completaLibro(db, id, campi, giro.id);
        if (r.modifiche?.length) {
          giro.con_modifiche++;
          giro.campi_riempiti += r.modifiche.length;
          for (const m of r.modifiche) giro.per_campo[m.campo] = (giro.per_campo[m.campo] || 0) + 1;
        }
        if (r.errori?.length && giro.errori.length < 50) giro.errori.push({ titolo, errori: r.errori });
      } catch (e) {
        if (giro.errori.length < 50) giro.errori.push({ titolo, errori: [e.message] });
      }
      giro.fatti++;
      await new Promise(r => setTimeout(r, PAUSA_MS));
    }
    giro.in_corso = false;
    giro.corrente = null;
    giro.finito_at = new Date().toISOString();
  })();
  return { ok: true, giro: statoGiro() };
}

function fermaGiro() {
  if (giro?.in_corso) giro.fermato = true;
  return statoGiro();
}

/* Riporta i campi al valore precedente, se nel frattempo non li hai cambiati. */
function annulla(db, { run_id, log_ids }) {
  let voci = [];
  if (run_id) voci = db.prepare('SELECT * FROM enrich_log WHERE run_id = ? AND undone = 0').all(run_id);
  else if (Array.isArray(log_ids) && log_ids.length) {
    voci = db.prepare(`SELECT * FROM enrich_log WHERE undone = 0 AND id IN (${log_ids.map(() => '?').join(',')})`).all(...log_ids);
  }
  let annullati = 0, cambiati = 0;
  db.transaction(() => {
    for (const v of voci) {
      if (!CAMPI[v.field] && v.field !== 'dewey_label' && v.field !== 'isbn10') continue;
      const attuale = db.prepare(`SELECT ${v.field} AS x FROM books WHERE id = ?`).get(v.book_id);
      if (!attuale) continue;
      if (String(attuale.x ?? '') !== String(v.new_value ?? '')) { cambiati++; continue; }
      db.prepare(`UPDATE books SET ${v.field} = ? WHERE id = ?`).run(v.old_value, v.book_id);
      db.prepare('UPDATE enrich_log SET undone = 1 WHERE id = ?').run(v.id);
      annullati++;
    }
  })();
  return { annullati, cambiati };
}

/* Quanti libri mancano di ciascun campo. */
function riepilogo(db) {
  const tot = db.prepare(`SELECT COUNT(*) AS n FROM books WHERE status <> 'wishlist'
                          AND COALESCE(item_type,'cartaceo') <> 'opera'`).get().n;
  const mancanti = {};
  for (const c of Object.keys(CAMPI)) {
    const cond = JSON_CAMPI.has(c) ? `(${c} IS NULL OR ${c} = '' OR ${c} = '[]')`
      : (c === 'pages' || c === 'year') ? `(${c} IS NULL OR ${c} = 0)` : `(${c} IS NULL OR ${c} = '')`;
    mancanti[c] = db.prepare(`SELECT COUNT(*) AS n FROM books WHERE status <> 'wishlist'
                              AND COALESCE(item_type,'cartaceo') <> 'opera' AND ${cond}`).get().n;
  }
  const mai = db.prepare(`SELECT COUNT(*) AS n FROM books WHERE status <> 'wishlist' AND enriched_at IS NULL
                          AND COALESCE(item_type,'cartaceo') <> 'opera'`).get().n;
  return { totale: tot, mai_completati: mai, mancanti, campi: CAMPI };
}

module.exports = { CAMPI, completaLibro, avviaGiro, fermaGiro, statoGiro, annulla, riepilogo };
