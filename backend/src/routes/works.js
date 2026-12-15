const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db');
const { chiaveTitolo, chiaveNome, numeroVolume, codiceLingua } = require('../services/testo');

/* ══════════════════════════════════════════════════════════════════════════
   Opere. Un'opera è il testo, indipendentemente da come è stato stampato:
   "Il Signore degli Anelli" è una sola opera anche se in casa ce ne sono
   l'edizione Rusconi, la Bompiani in tre volumi e l'originale inglese.
   Ogni record può appartenere a un'opera e dichiarare che cosa ne è
   (l'originale, una traduzione, una nuova edizione...).
   ══════════════════════════════════════════════════════════════════════════ */

const RELAZIONI = ['originale', 'traduzione', 'nuova_edizione', 'edizione_critica', 'adattamento', 'antologia'];

const CAMPI_LIBRO = `b.id, b.title, b.subtitle, b.original_title, b.uniform_title, b.year, b.publisher,
  b.language, b.original_language, b.cover_local, b.cover_url, b.cover_palette, b.cover_variant,
  b.item_type, b.format, b.work_id, b.work_relation, b.status,
  (SELECT GROUP_CONCAT(a.name, ', ') FROM authors a JOIN book_authors ba ON a.id = ba.author_id
    WHERE ba.book_id = b.id AND ba.role = 'author' ORDER BY ba.display_order) AS author_names,
  (SELECT GROUP_CONCAT(a.name, ', ') FROM authors a JOIN book_authors ba ON a.id = ba.author_id
    WHERE ba.book_id = b.id AND ba.role = 'translator' ORDER BY ba.display_order) AS translator_names`;

function relazioneProposta(libro, opera, linguaGruppo) {
  const lingua = codiceLingua(libro.language);
  const orig = codiceLingua(libro.original_language || opera?.original_language || linguaGruppo || '');
  if (lingua && orig && lingua !== orig) return 'traduzione';
  return 'originale';
}

/* Lingua originale di un gruppo di edizioni: quella dichiarata, se qualcuno
   la dichiara; altrimenti la lingua dell'edizione il cui titolo è il titolo
   originale di un'altra; altrimenti quella dell'edizione più antica. */
function linguaOriginale(membri) {
  const dichiarata = membri.find(m => m.original_language)?.original_language;
  if (dichiarata) return codiceLingua(dichiarata);
  const originali = new Set(membri.map(m => chiaveTitolo(m.original_title)).filter(Boolean));
  const fonte = membri.find(m => m.language && originali.has(chiaveTitolo(m.title)));
  if (fonte) return codiceLingua(fonte.language);
  const piuAntica = [...membri].filter(m => m.language).sort((a, b) => (a.year || 9999) - (b.year || 9999))[0];
  return piuAntica ? codiceLingua(piuAntica.language) : '';
}

// GET /api/works?search=
router.get('/', (req, res) => {
  const db = getDb();
  const q = (req.query.search || '').trim();
  const where = q ? 'WHERE w.title LIKE ? OR w.original_title LIKE ? OR w.author LIKE ?' : '';
  const p = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const opere = db.prepare(`
    SELECT w.*, (SELECT COUNT(*) FROM books b WHERE b.work_id = w.id) AS editions
      FROM works w ${where} ORDER BY w.title COLLATE NOCASE`).all(...p);
  res.json(opere);
});

/* Proposte di raggruppamento. Due record vanno insieme se hanno lo stesso
   primo autore e condividono una chiave di titolo: il titolo, il titolo
   originale o il titolo uniforme di SBN. Così l'edizione italiana col
   titolo originale "The Hobbit" si unisce all'edizione inglese "The Hobbit". */
// GET /api/works/proposte
router.get('/proposte', (req, res) => {
  const db = getDb();
  const libri = db.prepare(`
    SELECT ${CAMPI_LIBRO},
      (SELECT a.name FROM authors a JOIN book_authors ba ON a.id = ba.author_id
        WHERE ba.book_id = b.id AND ba.role = 'author' ORDER BY ba.display_order LIMIT 1) AS primo_autore
      FROM books b
     WHERE b.status <> 'wishlist'`).all();

  // unione per chiave: ogni chiave porta a un gruppo
  const padre = new Map();
  const trova = x => { while (padre.get(x) !== x) { padre.set(x, padre.get(padre.get(x))); x = padre.get(x); } return x; };
  const unisci = (a, b) => { const ra = trova(a), rb = trova(b); if (ra !== rb) padre.set(ra, rb); };
  const perChiave = new Map();
  for (const l of libri) {
    padre.set(l.id, l.id);
    const autore = chiaveNome(l.primo_autore);
    if (!autore) continue;
    // il numero di volume entra nella chiave: vol. 1 e vol. 2 non sono edizioni
    const volume = numeroVolume(l.title);
    for (const t of [l.title, l.original_title, l.uniform_title]) {
      const k = chiaveTitolo(t);
      if (k.length < 3) continue;
      const chiave = autore + '|' + k + '#' + volume;
      if (perChiave.has(chiave)) unisci(l.id, perChiave.get(chiave));
      else perChiave.set(chiave, l.id);
    }
  }
  const gruppi = new Map();
  for (const l of libri) {
    const r = trova(l.id);
    if (!gruppi.has(r)) gruppi.set(r, []);
    gruppi.get(r).push(l);
  }
  const ignorate = new Set(leggiIgnorate(db));
  const proposte = [];
  for (const membri of gruppi.values()) {
    if (membri.length < 2) continue;
    const opereEsistenti = [...new Set(membri.map(m => m.work_id).filter(Boolean))];
    // già tutti nella stessa opera: niente da proporre
    if (opereEsistenti.length === 1 && membri.every(m => m.work_id === opereEsistenti[0])) continue;
    const firma = membri.map(m => m.id).sort().join(',');
    if (ignorate.has(firma)) continue;
    // titolo proposto: quello originale se c'è, altrimenti il più antico
    const ordinati = [...membri].sort((a, b) => (a.year || 9999) - (b.year || 9999));
    const originale = membri.find(m => m.original_title)?.original_title;
    const lingua = linguaOriginale(membri);
    // titolo dell'opera: quello di un'edizione in lingua originale, se c'è
    const inOriginale = ordinati.find(m => lingua && codiceLingua(m.language) === lingua);
    const titolo = (inOriginale || ordinati[0]).uniform_title || (inOriginale || ordinati[0]).title;
    proposte.push({
      firma,
      titolo,
      titolo_originale: originale || null,
      lingua_originale: lingua || null,
      autore: membri[0].primo_autore,
      opera_esistente: opereEsistenti[0] || null,
      libri: ordinati.map(m => ({ ...m, relazione_proposta: m.work_relation || relazioneProposta(m, null, lingua) })),
    });
  }
  proposte.sort((a, b) => b.libri.length - a.libri.length || a.titolo.localeCompare(b.titolo));
  res.json(proposte);
});

function leggiIgnorate(db) {
  try {
    const r = db.prepare("SELECT value FROM settings WHERE key = 'opereIgnorate'").get();
    return r ? JSON.parse(r.value) : [];
  } catch { return []; }
}

// POST /api/works/proposte/ignora — { firma }
router.post('/proposte/ignora', (req, res) => {
  const db = getDb();
  const lista = leggiIgnorate(db);
  if (req.body.firma && !lista.includes(req.body.firma)) lista.push(req.body.firma);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('opereIgnorate', ?)").run(JSON.stringify(lista));
  res.json({ ok: true });
});

// GET /api/works/:id — l'opera con tutte le sue edizioni
router.get('/:id', (req, res) => {
  const db = getDb();
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(req.params.id);
  if (!w) return res.status(404).json({ error: 'Opera non trovata' });
  const edizioni = db.prepare(`SELECT ${CAMPI_LIBRO} FROM books b WHERE b.work_id = ?
                               ORDER BY b.year IS NULL, b.year, b.title`).all(w.id);
  res.json({ ...w, edizioni });
});

/* Collega un insieme di libri a un'opera, con la relazione di ciascuno. */
function collega(db, workId, libri) {
  const upd = db.prepare("UPDATE books SET work_id = ?, work_relation = ?, updated_at = datetime('now') WHERE id = ?");
  const opera = db.prepare('SELECT * FROM works WHERE id = ?').get(workId);
  for (const l of libri || []) {
    const id = typeof l === 'string' ? l : l.book_id || l.id;
    if (!id) continue;
    let rel = typeof l === 'object' ? (l.relation || l.relazione) : null;
    if (!RELAZIONI.includes(rel)) {
      const b = db.prepare('SELECT language, original_language FROM books WHERE id = ?').get(id);
      rel = b ? relazioneProposta(b, opera) : 'originale';
    }
    upd.run(workId, rel, id);
  }
}

// POST /api/works — { title, original_title, author, original_language, year, notes, libri: [{book_id, relation}] }
router.post('/', (req, res) => {
  const db = getDb();
  const { title, original_title, author, original_language, year, notes, sbn_uniform_title, libri } = req.body;
  if (!title?.trim()) return res.status(400).json({ error: 'Il titolo dell\'opera è obbligatorio' });
  const id = uuidv4();
  db.transaction(() => {
    db.prepare(`INSERT INTO works (id, title, original_title, author, original_language, year, notes, sbn_uniform_title)
                VALUES (?,?,?,?,?,?,?,?)`)
      .run(id, title.trim(), original_title || null, author || null, original_language || null,
           year || null, notes || null, sbn_uniform_title || null);
    collega(db, id, libri);
  })();
  res.status(201).json(db.prepare('SELECT * FROM works WHERE id = ?').get(id));
});

// PATCH /api/works/:id
router.patch('/:id', (req, res) => {
  const db = getDb();
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(req.params.id);
  if (!w) return res.status(404).json({ error: 'Opera non trovata' });
  const campi = ['title', 'original_title', 'author', 'original_language', 'year', 'notes', 'sbn_uniform_title'];
  const set = [], val = [];
  for (const k of campi) if (k in req.body) { set.push(`${k} = ?`); val.push(req.body[k] === '' ? null : req.body[k]); }
  if (set.length) {
    set.push("updated_at = datetime('now')");
    db.prepare(`UPDATE works SET ${set.join(', ')} WHERE id = ?`).run(...val, w.id);
  }
  res.json(db.prepare('SELECT * FROM works WHERE id = ?').get(w.id));
});

// DELETE /api/works/:id — l'opera sparisce, i libri restano
router.delete('/:id', (req, res) => {
  const db = getDb();
  db.transaction(() => {
    db.prepare('UPDATE books SET work_id = NULL, work_relation = NULL WHERE work_id = ?').run(req.params.id);
    db.prepare('DELETE FROM works WHERE id = ?').run(req.params.id);
  })();
  res.json({ ok: true });
});

// POST /api/works/:id/libri — { libri: [{ book_id, relation }] }
router.post('/:id/libri', (req, res) => {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM works WHERE id = ?').get(req.params.id)) {
    return res.status(404).json({ error: 'Opera non trovata' });
  }
  collega(db, req.params.id, req.body.libri);
  res.json({ ok: true });
});

// DELETE /api/works/:id/libri/:bookId — il libro esce dall'opera
router.delete('/:id/libri/:bookId', (req, res) => {
  getDb().prepare('UPDATE books SET work_id = NULL, work_relation = NULL WHERE id = ? AND work_id = ?')
    .run(req.params.bookId, req.params.id);
  res.json({ ok: true });
});

module.exports = router;
module.exports.RELAZIONI = RELAZIONI;
