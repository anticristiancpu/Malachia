const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { getDb } = require('../db');
const M = require('../vicinato/motore');
const { DOVE_FISICI, PESI_DEFAULT, leggiPesi } = require('../vicinato/profili');
const wikidata = require('../vicinato/wikidata');

/* ══════════════════════════════════════════════════════════════════════════
   Buon vicinato: API.

   La fila sta in books.vic_position (valori distanziati di 10, così un libro
   si inserisce fra due vicini prendendo il punto medio) e books.vic_section_id
   (la sezione a cui appartiene). Le sezioni stanno in vic_sections.
   Il riordino generale si calcola prima come proposta e si applica solo su
   conferma; un libro nuovo si colloca fra due vicini senza muovere gli altri.
   ══════════════════════════════════════════════════════════════════════════ */

const PASSO = 10;

function leggiImpostazione(db, chiave, predefinito) {
  try {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(chiave);
    return r ? JSON.parse(r.value) : predefinito;
  } catch { return predefinito; }
}
function scriviImpostazione(db, chiave, valore) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)').run(chiave, JSON.stringify(valore));
}

const CAMPI_CARTA = `b.id, b.title, b.subtitle, b.year, b.publisher, b.cover_local, b.cover_url, b.cover_palette,
  b.cover_variant, b.dewey, b.vic_section_id, b.vic_position, b.vic_pinned, b.vic_reason, b.pages, b.format,
  (SELECT GROUP_CONCAT(a.name, ', ') FROM authors a JOIN book_authors ba ON a.id = ba.author_id
    WHERE ba.book_id = b.id AND ba.role = 'author' ORDER BY ba.display_order) AS author_names`;

function filaAttuale(db) {
  return db.prepare(`SELECT ${CAMPI_CARTA} FROM books b WHERE ${DOVE_FISICI} AND b.vic_position IS NOT NULL
                     ORDER BY b.vic_position`).all();
}

// GET /api/vicinato — sezioni in ordine con i loro libri, e i libri da collocare
router.get('/', (req, res) => {
  const db = getDb();
  const sezioni = db.prepare('SELECT * FROM vic_sections ORDER BY position').all()
    .map(s => ({ ...s, terms: JSON.parse(s.terms || '[]'), libri: [] }));
  const perId = new Map(sezioni.map(s => [s.id, s]));
  const senzaSezione = [];
  for (const l of filaAttuale(db)) {
    const s = perId.get(l.vic_section_id);
    (s ? s.libri : senzaSezione).push(l);
  }
  const daCollocare = db.prepare(`SELECT ${CAMPI_CARTA} FROM books b WHERE ${DOVE_FISICI}
                                  AND b.vic_position IS NULL ORDER BY b.added_at DESC`).all();
  res.json({
    sezioni: sezioni.filter(s => s.libri.length),
    senza_sezione: senzaSezione,
    da_collocare: daCollocare,
    ultimo_riordino: leggiImpostazione(db, 'vicinatoUltimo', null),
    misure: leggiImpostazione(db, 'vicinatoSezioni', { min: 12, max: 60 }),
  });
});

/* ── Riordino generale: proposta e applicazione ─────────────────────── */
const proposte = new Map();

// POST /api/vicinato/calcola — { min, max }
router.post('/calcola', (req, res) => {
  const db = getDb();
  const t0 = Date.now();
  const misure = { ...leggiImpostazione(db, 'vicinatoSezioni', { min: 12, max: 60 }), ...(req.body || {}) };
  misure.min = Math.max(3, parseInt(misure.min) || 12);
  misure.max = Math.max(misure.min + 2, parseInt(misure.max) || 60);
  scriviImpostazione(db, 'vicinatoSezioni', { min: misure.min, max: misure.max });

  const modello = M.preparaModello(db);
  if (!modello.libri.length) return res.status(400).json({ error: 'Nessun libro cartaceo da collocare' });
  const attuale = filaAttuale(db);
  const fissati = new Set(modello.libri.filter(l => l.vic_pinned).map(l => l.id));
  const fila = M.costruisciFila(modello, { filaAttuale: attuale.map(l => l.id), fissati });
  const tagli = M.tagliaSezioni(fila, modello.sim, misure);
  const gruppi = tagli.map(([a, b]) => fila.slice(a, b));
  const nomi = M.nomina(modello, gruppi);

  // abbinamento con le sezioni di prima, per conservarne identità e nomi bloccati
  const vecchie = db.prepare('SELECT * FROM vic_sections').all();
  const membriVecchi = new Map(vecchie.map(s => [s.id, new Set()]));
  for (const l of attuale) membriVecchi.get(l.vic_section_id)?.add(l.id);
  const usate = new Set();
  const sezioni = gruppi.map((ids, i) => {
    let meglio = null;
    for (const v of vecchie) {
      if (usate.has(v.id)) continue;
      const m = membriVecchi.get(v.id);
      const comuni = ids.filter(id => m.has(id)).length;
      const jacc = comuni / (ids.length + m.size - comuni || 1);
      if (jacc > 0.3 && (!meglio || jacc > meglio.jacc)) meglio = { v, jacc };
    }
    if (meglio) usate.add(meglio.v.id);
    const bloccato = meglio?.v.name_locked;
    return {
      id: meglio?.v.id || null,
      nome: bloccato ? meglio.v.name : nomi[i].nome,
      nome_bloccato: !!bloccato,
      nome_precedente: meglio?.v.name || null,
      termini: nomi[i].termini,
      libri: ids,
    };
  });

  // differenze rispetto a oggi
  const sezioneDi = new Map(attuale.map(l => [l.id, l.vic_section_id]));
  const sinistraDi = new Map(attuale.map((l, i) => [l.id, i ? attuale[i - 1].id : null]));
  let cambianoSezione = 0, cambianoVicino = 0, nuovi = 0;
  const idNuovaSezione = new Map();
  sezioni.forEach((s, i) => s.libri.forEach(id => idNuovaSezione.set(id, s.id || 'nuova-' + i)));
  fila.forEach((id, i) => {
    if (!sezioneDi.has(id)) { nuovi++; return; }
    if (sezioneDi.get(id) !== idNuovaSezione.get(id)) cambianoSezione++;
    if (sinistraDi.get(id) !== (i ? fila[i - 1] : null)) cambianoVicino++;
  });

  const token = crypto.randomUUID();
  proposte.set(token, { fila, sezioni, creata: Date.now() });
  for (const [t, p] of proposte) if (Date.now() - p.creata > 3600_000) proposte.delete(t);

  const titoli = new Map(modello.libri.map(l => [l.id, l.title]));
  res.json({
    token,
    millisecondi: Date.now() - t0,
    libri: fila.length,
    misure,
    differenze: { cambiano_sezione: cambianoSezione, cambiano_vicino: cambianoVicino, nuovi,
                  sezioni_prima: vecchie.length, sezioni_dopo: sezioni.length },
    sezioni: sezioni.map(s => ({
      id: s.id, nome: s.nome, nome_bloccato: s.nome_bloccato, nome_precedente: s.nome_precedente,
      termini: s.termini.map(t => t.testo), quanti: s.libri.length,
      primi: s.libri.slice(0, 3).map(id => titoli.get(id)),
      ultimi: s.libri.slice(-2).map(id => titoli.get(id)),
    })),
  });
});

// POST /api/vicinato/applica — { token }
router.post('/applica', (req, res) => {
  const db = getDb();
  const p = proposte.get(req.body?.token);
  if (!p) return res.status(410).json({ error: 'La proposta è scaduta: ricalcolala' });
  const prima = new Map(db.prepare(`SELECT id, vic_section_id FROM books WHERE vic_position IS NOT NULL`).all()
    .map(r => [r.id, r.vic_section_id]));
  let spostati = 0;
  db.transaction(() => {
    const tenute = new Set();
    const insS = db.prepare('INSERT INTO vic_sections (id, name, name_locked, position, terms) VALUES (?,?,?,?,?)');
    const updS = db.prepare('UPDATE vic_sections SET name = ?, position = ?, terms = ? WHERE id = ?');
    const updB = db.prepare('UPDATE books SET vic_section_id = ?, vic_position = ? WHERE id = ?');
    const log = db.prepare(`INSERT INTO vic_moves (book_id, from_section, to_section, left_id, right_id, reason, origin)
                            VALUES (?,?,?,?,?,?, 'riordino')`);
    let pos = 0;
    p.sezioni.forEach((s, i) => {
      const id = s.id || crypto.randomUUID();
      s.idFinale = id;
      tenute.add(id);
      const termini = JSON.stringify(s.termini.map(t => t.testo));
      if (s.id) updS.run(s.nome, (i + 1) * PASSO, termini, id);
      else insS.run(id, s.nome, 0, (i + 1) * PASSO, termini);
    });
    const sezioneDi = new Map();
    for (const s of p.sezioni) for (const b of s.libri) sezioneDi.set(b, s.idFinale);
    p.fila.forEach((b, i) => {
      pos += PASSO;
      const nuova = sezioneDi.get(b);
      updB.run(nuova, pos, b);
      if (prima.get(b) !== nuova) {
        spostati++;
        log.run(b, prima.get(b) || null, nuova, p.fila[i - 1] || null, p.fila[i + 1] || null, 'riordino generale');
      }
    });
    // le sezioni rimaste vuote spariscono
    for (const v of db.prepare('SELECT id FROM vic_sections').all()) {
      if (!tenute.has(v.id)) db.prepare('DELETE FROM vic_sections WHERE id = ?').run(v.id);
    }
    scriviImpostazione(db, 'vicinatoUltimo', new Date().toISOString());
  })();
  proposte.delete(req.body.token);
  res.json({ ok: true, libri: p.fila.length, sezioni: p.sezioni.length, cambiano_sezione: spostati });
});

/* ── Un libro alla volta ────────────────────────────────────────────── */

/* I posti migliori per un libro nella fila attuale. */
function postiMigliori(modello, bookId, fila, quanti = 3) {
  const { sim } = modello;
  const s = fila.map(l => sim(bookId, l.id));
  const posti = [];
  for (let i = 0; i <= fila.length; i++) {
    const sx = i > 0 ? s[i - 1] : null, dx = i < fila.length ? s[i] : null;
    const v = sx !== null && dx !== null ? (sx + dx) / 2 : (sx ?? dx ?? 0) * 0.8;
    posti.push({ i, v });
  }
  posti.sort((a, b) => b.v - a.v);
  const scelti = [];
  for (const p of posti) {
    if (scelti.some(x => Math.abs(x.i - p.i) < 3)) continue;
    scelti.push(p);
    if (scelti.length === quanti) break;
  }
  return scelti.map(({ i, v }) => {
    const sinistra = fila[i - 1] || null, destra = fila[i] || null;
    return {
      punteggio: Math.round(v * 1000) / 1000,
      after_id: sinistra?.id || null,
      sinistra, destra,
      motivi_sinistra: sinistra ? M.motivi(modello, bookId, sinistra.id) : [],
      motivi_destra: destra ? M.motivi(modello, bookId, destra.id) : [],
      sezione_id: sinistra?.vic_section_id || destra?.vic_section_id || null,
    };
  });
}

// GET /api/vicinato/proposta/:bookId — dove metterlo
router.get('/proposta/:bookId', (req, res) => {
  const db = getDb();
  const modello = M.preparaModello(db);
  if (!modello.perId.has(req.params.bookId)) return res.status(404).json({ error: 'Non è un libro cartaceo' });
  const fila = filaAttuale(db).filter(l => l.id !== req.params.bookId);
  const sezioni = new Map(db.prepare('SELECT id, name FROM vic_sections').all().map(s => [s.id, s.name]));
  const posti = postiMigliori(modello, req.params.bookId, fila).map(p => ({ ...p, sezione: sezioni.get(p.sezione_id) || null }));
  res.json({ posti });
});

/* Mette un libro dopo after_id (null = in testa), senza muovere gli altri. */
function colloca(db, bookId, afterId, { motivo = null, origine = 'manuale', sezioneId } = {}) {
  const libro = db.prepare('SELECT id, vic_section_id, vic_position FROM books WHERE id = ?').get(bookId);
  if (!libro) throw new Error('Libro non trovato');
  const fila = filaAttuale(db).filter(l => l.id !== bookId);
  const i = afterId ? fila.findIndex(l => l.id === afterId) : -1;
  if (afterId && i < 0) throw new Error('Il vicino indicato non è nella fila');
  const sx = i >= 0 ? fila[i] : null, dx = fila[i + 1] || null;
  let pos;
  if (sx && dx) pos = (sx.vic_position + dx.vic_position) / 2;
  else if (sx) pos = sx.vic_position + PASSO;
  else if (dx) pos = dx.vic_position - PASSO;
  else pos = PASSO;
  const sezione = sezioneId !== undefined ? sezioneId : (sx?.vic_section_id || dx?.vic_section_id || null);
  db.transaction(() => {
    db.prepare('UPDATE books SET vic_position = ?, vic_section_id = ?, vic_reason = COALESCE(?, vic_reason) WHERE id = ?')
      .run(pos, sezione, motivo, bookId);
    db.prepare(`INSERT INTO vic_moves (book_id, from_section, to_section, left_id, right_id, reason, origin)
                VALUES (?,?,?,?,?,?,?)`)
      .run(bookId, libro.vic_section_id, sezione, sx?.id || null, dx?.id || null, motivo, origine);
    // posizioni troppo vicine: si rinumera tutta la fila
    if ((sx && Math.abs(pos - sx.vic_position) < 0.001) || (dx && Math.abs(dx.vic_position - pos) < 0.001)) {
      const tutti = db.prepare(`SELECT id FROM books b WHERE ${DOVE_FISICI} AND vic_position IS NOT NULL ORDER BY vic_position`).all();
      const upd = db.prepare('UPDATE books SET vic_position = ? WHERE id = ?');
      tutti.forEach((r, k) => upd.run((k + 1) * PASSO, r.id));
    }
  })();
  return { posizione: pos, sezione_id: sezione };
}

// POST /api/vicinato/colloca — { book_id, after_id, motivo, section_id }
router.post('/colloca', (req, res) => {
  try {
    const { book_id, after_id = null, motivo = null, section_id } = req.body || {};
    res.json(colloca(getDb(), book_id, after_id, { motivo, sezioneId: section_id }));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// POST /api/vicinato/colloca-tutti — mette ogni libro da collocare nel suo posto migliore
router.post('/colloca-tutti', (req, res) => {
  const db = getDb();
  const daFare = db.prepare(`SELECT id FROM books b WHERE ${DOVE_FISICI} AND b.vic_position IS NULL`).all();
  if (!daFare.length) return res.json({ collocati: 0 });
  const modello = M.preparaModello(db);
  let n = 0;
  for (const { id } of daFare) {
    const fila = filaAttuale(db);
    if (!fila.length) { colloca(db, id, null, { origine: 'proposta', sezioneId: null }); n++; continue; }
    const [meglio] = postiMigliori(modello, id, fila, 1);
    const motivo = [...new Set([...(meglio?.motivi_sinistra || []), ...(meglio?.motivi_destra || [])])].slice(0, 3).join(', ') || null;
    colloca(db, id, meglio?.after_id || null, { motivo, origine: 'proposta', sezioneId: meglio?.sezione_id ?? null });
    n++;
  }
  res.json({ collocati: n });
});

// GET /api/vicinato/libro/:id — vicini, motivi, sezione e storia di un libro
router.get('/libro/:id', (req, res) => {
  const db = getDb();
  const fila = filaAttuale(db);
  const i = fila.findIndex(l => l.id === req.params.id);
  const libro = db.prepare(`SELECT id, vic_section_id, vic_position, vic_pinned, vic_reason FROM books b
                            WHERE b.id = ? AND ${DOVE_FISICI}`).get(req.params.id);
  if (!libro) return res.json({ fisico: false });
  const storia = db.prepare(`SELECT m.*, s1.name AS da_nome, s2.name AS a_nome,
        (SELECT title FROM books WHERE id = m.left_id) AS sinistra_titolo,
        (SELECT title FROM books WHERE id = m.right_id) AS destra_titolo
      FROM vic_moves m LEFT JOIN vic_sections s1 ON s1.id = m.from_section
      LEFT JOIN vic_sections s2 ON s2.id = m.to_section
      WHERE m.book_id = ? ORDER BY m.id DESC LIMIT 20`).all(req.params.id);
  if (i < 0) return res.json({ fisico: true, collocato: false, ...libro, storia });
  const modello = M.preparaModello(db);
  const conMotivi = l => ({ ...l, motivi: M.motivi(modello, req.params.id, l.id) });
  const sezione = libro.vic_section_id ? db.prepare('SELECT id, name, name_locked FROM vic_sections WHERE id = ?').get(libro.vic_section_id) : null;
  res.json({
    fisico: true, collocato: true, ...libro, sezione,
    indice: i + 1, totale: fila.length,
    sinistra: fila.slice(Math.max(0, i - 2), i).map(conMotivi),
    destra: fila.slice(i + 1, i + 3).map(conMotivi),
    storia,
  });
});

// PATCH /api/vicinato/libro/:id — { pinned, reason }
router.patch('/libro/:id', (req, res) => {
  const db = getDb();
  const set = [], val = [];
  if ('pinned' in req.body) { set.push('vic_pinned = ?'); val.push(req.body.pinned ? 1 : 0); }
  if ('reason' in req.body) { set.push('vic_reason = ?'); val.push(req.body.reason || null); }
  if (!set.length) return res.json({ ok: true });
  db.prepare(`UPDATE books SET ${set.join(', ')} WHERE id = ?`).run(...val, req.params.id);
  res.json({ ok: true });
});

// DELETE /api/vicinato/libro/:id — toglie il libro dalla fila (torna da collocare)
router.delete('/libro/:id', (req, res) => {
  getDb().prepare('UPDATE books SET vic_position = NULL, vic_section_id = NULL WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// PATCH /api/vicinato/sezioni/:id — { name, name_locked }
router.patch('/sezioni/:id', (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM vic_sections WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Sezione non trovata' });
  const nome = 'name' in req.body ? String(req.body.name || '').trim() || s.name : s.name;
  const blocco = 'name_locked' in req.body ? (req.body.name_locked ? 1 : 0) : ('name' in req.body ? 1 : s.name_locked);
  db.prepare('UPDATE vic_sections SET name = ?, name_locked = ? WHERE id = ?').run(nome, blocco, s.id);
  res.json(db.prepare('SELECT * FROM vic_sections WHERE id = ?').get(s.id));
});

// GET /api/vicinato/spostamenti — diario degli spostamenti
router.get('/spostamenti', (req, res) => {
  const righe = getDb().prepare(`SELECT m.*, b.title, s1.name AS da_nome, s2.name AS a_nome
      FROM vic_moves m LEFT JOIN books b ON b.id = m.book_id
      LEFT JOIN vic_sections s1 ON s1.id = m.from_section LEFT JOIN vic_sections s2 ON s2.id = m.to_section
      ORDER BY m.id DESC LIMIT ?`).all(Math.min(parseInt(req.query.limit) || 200, 2000));
  res.json(righe);
});

// GET/PUT /api/vicinato/pesi
router.get('/pesi', (req, res) => res.json({ pesi: leggiPesi(getDb()), predefiniti: PESI_DEFAULT }));
router.put('/pesi', (req, res) => {
  const db = getDb();
  const pesi = {};
  for (const k of Object.keys(PESI_DEFAULT)) {
    const v = parseFloat(req.body?.[k]);
    if (Number.isFinite(v) && v >= 0 && v <= 10) pesi[k] = v;
  }
  scriviImpostazione(db, 'vicinatoPesi', pesi);
  res.json({ pesi: leggiPesi(db) });
});

// Wikidata degli autori
router.get('/wikidata', (req, res) => {
  const db = getDb();
  const conteggi = db.prepare(`SELECT COUNT(*) AS totali,
      SUM(CASE WHEN wikidata_at IS NOT NULL THEN 1 ELSE 0 END) AS cercati,
      SUM(CASE WHEN wikidata_id IS NOT NULL THEN 1 ELSE 0 END) AS trovati FROM authors`).get();
  res.json({ ...conteggi, giro: wikidata.statoGiro() });
});
router.post('/wikidata/avvia', (req, res) => res.json(wikidata.avvia(getDb(), req.body || {})));
router.post('/wikidata/ferma', (req, res) => res.json(wikidata.ferma()));

/* ── Piano: la fila versata negli scaffali veri ────────────────────────
   Gli scaffali fisici di una libreria, nel loro ordine, e i loro ripiani
   (le etichette della fila dello scaffale) con la larghezza utile. Lo
   spessore di ogni libro si stima dalle pagine e dalla rilegatura. */
const LARGHEZZA_DEFAULT = 80;

function spessore(l) {
  const pagine = l.pages || 280;
  const base = pagine * 0.0055 + (l.format === 'hardcover' ? 0.5 : 0.2);
  const tomi = Math.max(1, l.volumes_count || 1);
  return Math.round((base + (tomi - 1) * 0.4) * 10) / 10;
}

function ripianiDellaLibreria(db, libraryId) {
  // 'tutte': gli scaffali fisici di tutte le librerie, una libreria dopo l'altra
  const scaffali = libraryId === 'tutte'
    ? db.prepare(`SELECT s.* FROM shelves s LEFT JOIN libraries l ON l.id = s.library_id
                   WHERE COALESCE(s.kind,'tematico') = 'fisico'
                   ORDER BY l.position IS NULL, l.position, s.position IS NULL, s.position, s.name`).all()
    : db.prepare(`SELECT * FROM shelves WHERE COALESCE(kind,'tematico') = 'fisico'
        AND ${libraryId ? 'library_id = ?' : 'library_id IS NULL'} ORDER BY position IS NULL, position, name`)
      .all(...(libraryId ? [libraryId] : []));
  const ripiani = [];
  for (const s of scaffali) {
    if (!s.base_hidden) {
      ripiani.push({ shelf_id: s.id, scaffale: s.name, section_id: null, nome: s.base_label || 'Nuovi arrivi',
                     larghezza: s.base_width_cm || LARGHEZZA_DEFAULT });
    }
    for (const r of db.prepare('SELECT * FROM shelf_sections WHERE shelf_id = ? ORDER BY position IS NULL, position, created_at').all(s.id)) {
      ripiani.push({ shelf_id: s.id, scaffale: s.name, section_id: r.id, nome: r.name || 'Ripiano',
                     larghezza: r.width_cm || LARGHEZZA_DEFAULT });
    }
  }
  return { scaffali, ripiani };
}

function calcolaPiano(db, libraryId) {
  const { scaffali, ripiani } = ripianiDellaLibreria(db, libraryId);
  const fila = db.prepare(`SELECT ${CAMPI_CARTA}, b.volumes_count FROM books b WHERE ${DOVE_FISICI}
                           AND b.vic_position IS NOT NULL ORDER BY b.vic_position`).all();
  const nomiSezioni = new Map(db.prepare('SELECT id, name FROM vic_sections').all().map(s => [s.id, s.name]));
  const piano = ripiani.map(r => ({ ...r, libri: [], occupato: 0 }));
  const fuori = [];
  let k = 0;
  for (const l of fila) {
    const sp = spessore(l);
    while (k < piano.length && piano[k].occupato + sp > piano[k].larghezza && piano[k].libri.length) k++;
    if (k >= piano.length) { fuori.push({ ...l, spessore: sp }); continue; }
    piano[k].libri.push({ id: l.id, title: l.title, author_names: l.author_names, spessore: sp,
                          sezione: nomiSezioni.get(l.vic_section_id) || null });
    piano[k].occupato = Math.round((piano[k].occupato + sp) * 10) / 10;
  }
  const capienza = piano.reduce((s, r) => s + r.larghezza, 0);
  const necessario = Math.round(fila.reduce((s, l) => s + spessore(l), 0));
  return {
    scaffali: scaffali.map(s => ({ id: s.id, name: s.name })),
    ripiani: piano.map(r => ({
      ...r,
      sezioni: [...new Set(r.libri.map(x => x.sezione).filter(Boolean))],
      primo: r.libri[0]?.title || null, ultimo: r.libri[r.libri.length - 1]?.title || null,
    })),
    fuori: fuori.map(l => ({ id: l.id, title: l.title, author_names: l.author_names })),
    capienza_cm: capienza, necessario_cm: necessario,
  };
}

// GET /api/vicinato/piano?library_id=
router.get('/piano', (req, res) => {
  res.json(calcolaPiano(getDb(), req.query.library_id || null));
});

// PATCH /api/vicinato/ripiano — { shelf_id, section_id|null, width_cm }
router.patch('/ripiano', (req, res) => {
  const db = getDb();
  const w = parseFloat(req.body?.width_cm);
  const v = Number.isFinite(w) && w > 0 ? w : null;
  if (req.body.section_id) db.prepare('UPDATE shelf_sections SET width_cm = ? WHERE id = ?').run(v, req.body.section_id);
  else db.prepare('UPDATE shelves SET base_width_cm = ? WHERE id = ?').run(v, req.body.shelf_id);
  res.json({ ok: true });
});

/* Scrive il piano negli scaffali: i libri cartacei che c'erano escono,
   entrano quelli del piano nell'ordine della fila. Ebook e opere d'arte
   restano dove sono. Prima si fa una copia del database. */
// POST /api/vicinato/piano/applica — { library_id }
router.post('/piano/applica', (req, res) => {
  const db = getDb();
  const piano = calcolaPiano(db, req.body?.library_id || null);
  if (!piano.ripiani.length) return res.status(400).json({ error: 'Questa libreria non ha scaffali fisici' });
  try { copiaDiSicurezza(db, 'prima-del-piano'); }
  catch (e) { return res.status(500).json({ error: 'Copia di sicurezza non riuscita: ' + e.message }); }
  const idsScaffali = piano.scaffali.map(s => s.id);
  db.transaction(() => {
    const segnaposti = idsScaffali.map(() => '?').join(',');
    db.prepare(`DELETE FROM shelf_books WHERE shelf_id IN (${segnaposti}) AND book_id IN (
                  SELECT b.id FROM books b WHERE ${DOVE_FISICI})`).run(...idsScaffali);
    for (const shelfId of idsScaffali) {
      const ripiani = piano.ripiani.filter(r => r.shelf_id === shelfId);
      const resto = db.prepare('SELECT book_id, section_id, position FROM shelf_books WHERE shelf_id = ? ORDER BY position').all(shelfId);
      let pos = 0;
      const updB = db.prepare('UPDATE shelf_books SET position = ? WHERE shelf_id = ? AND book_id = ?');
      const insB = db.prepare('INSERT OR REPLACE INTO shelf_books (shelf_id, book_id, position, section_id) VALUES (?,?,?,?)');
      for (const r of ripiani) {
        if (r.section_id) { pos += PASSO; db.prepare('UPDATE shelf_sections SET position = ? WHERE id = ?').run(pos, r.section_id); }
        for (const l of r.libri) { pos += PASSO; insB.run(shelfId, l.id, pos, r.section_id); }
        // ebook e opere che stavano su questo ripiano, in coda
        for (const x of resto.filter(x => (x.section_id || null) === r.section_id)) { pos += PASSO; updB.run(pos, shelfId, x.book_id); }
      }
    }
  })();
  res.json({ ok: true, ripiani: piano.ripiani.length, fuori: piano.fuori.length });
});

function copiaDiSicurezza(db, etichetta) {
  const fs = require('fs');
  const { DB_PATH } = require('../db');
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const dest = `${DB_PATH}.${etichetta}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  db.pragma('wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(DB_PATH, dest);
}

module.exports = router;
module.exports.colloca = colloca;
