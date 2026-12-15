const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db');
const { nuovoInventario } = require('../db/inventario');

/* ══════════════════════════════════════════════════════════════════════════
   Copie fisiche. Il record descrive l'edizione; la copia è il volume che hai
   in mano, con il suo numero d'inventario, le sue condizioni e la sua storia.
   books.copies_owned resta allineato al numero di copie, perché altre parti
   dell'app lo leggono.
   ══════════════════════════════════════════════════════════════════════════ */

const STATI = ['presente', 'mancante', 'perso', 'ceduto'];
const CAMPI = [
  'inventory_number', 'stato', 'condition', 'spine_condition', 'binding_condition',
  'foxing', 'underlinings', 'missing_pages', 'smell_notes', 'provenance', 'previous_owners',
  'ex_libris', 'stamps', 'manuscript_notes', 'inscriptions', 'signed', 'acquisition',
  'supplier', 'purchase_date', 'price', 'market_value', 'insurance_value', 'for_sale',
  'asking_price', 'notes',
];

function leggi(c) {
  if (!c) return c;
  let inscriptions = [];
  try { inscriptions = JSON.parse(c.inscriptions || '[]'); } catch {}
  return { ...c, inscriptions };
}

function allineaConteggio(db, bookId) {
  const n = db.prepare("SELECT COUNT(*) AS n FROM copies WHERE book_id = ? AND stato <> 'ceduto'").get(bookId).n;
  db.prepare("UPDATE books SET copies_owned = ?, updated_at = datetime('now') WHERE id = ?").run(Math.max(n, 1), bookId);
}

// GET /api/copies?book_id=
router.get('/', (req, res) => {
  const db = getDb();
  if (!req.query.book_id) return res.status(400).json({ error: 'book_id richiesto' });
  res.json(db.prepare('SELECT * FROM copies WHERE book_id = ? ORDER BY numero').all(req.query.book_id).map(leggi));
});

// GET /api/copies/codice/:code — una copia dal numero d'inventario
router.get('/codice/:code', (req, res) => {
  const db = getDb();
  const code = String(req.params.code).trim().toUpperCase();
  const c = db.prepare('SELECT * FROM copies WHERE UPPER(inventory_number) = ?').get(code);
  if (!c) return res.status(404).json({ error: 'Nessuna copia con questo numero' });
  const libro = db.prepare('SELECT id, title FROM books WHERE id = ?').get(c.book_id);
  res.json({ ...leggi(c), libro });
});

// POST /api/copies — { book_id, ...campi }
router.post('/', (req, res) => {
  const db = getDb();
  const { book_id } = req.body;
  if (!book_id || !db.prepare('SELECT 1 FROM books WHERE id = ?').get(book_id)) {
    return res.status(400).json({ error: 'Libro non valido' });
  }
  const numero = (db.prepare('SELECT MAX(numero) AS m FROM copies WHERE book_id = ?').get(book_id).m || 0) + 1;
  const id = uuidv4();
  db.prepare('INSERT INTO copies (id, book_id, numero, inventory_number) VALUES (?,?,?,?)')
    .run(id, book_id, numero, (req.body.inventory_number || '').trim() || nuovoInventario(db));
  aggiorna(db, id, req.body);
  allineaConteggio(db, book_id);
  res.status(201).json(leggi(db.prepare('SELECT * FROM copies WHERE id = ?').get(id)));
});

function aggiorna(db, id, corpo) {
  const set = [], val = [];
  for (const k of CAMPI) {
    if (!(k in corpo) || k === 'inventory_number' && !String(corpo[k] || '').trim()) continue;
    let v = corpo[k];
    if (k === 'stato' && !STATI.includes(v)) continue;
    if (k === 'inscriptions') v = typeof v === 'string' ? v : JSON.stringify(v || []);
    else if (typeof v === 'boolean') v = v ? 1 : 0;
    else if (v === '') v = null;
    set.push(`${k} = ?`); val.push(v);
  }
  if (!set.length) return;
  set.push("updated_at = datetime('now')");
  db.prepare(`UPDATE copies SET ${set.join(', ')} WHERE id = ?`).run(...val, id);
}

// PATCH /api/copies/:id
router.patch('/:id', (req, res) => {
  const db = getDb();
  const c = db.prepare('SELECT * FROM copies WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Copia non trovata' });
  if (req.body.inventory_number) {
    const n = String(req.body.inventory_number).trim();
    const altro = db.prepare('SELECT 1 FROM copies WHERE inventory_number = ? AND id <> ?').get(n, c.id);
    if (altro) return res.status(409).json({ error: `Il numero ${n} è già di un'altra copia` });
  }
  aggiorna(db, c.id, req.body);
  allineaConteggio(db, c.book_id);
  res.json(leggi(db.prepare('SELECT * FROM copies WHERE id = ?').get(c.id)));
});

// DELETE /api/copies/:id
router.delete('/:id', (req, res) => {
  const db = getDb();
  const c = db.prepare('SELECT * FROM copies WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Copia non trovata' });
  db.prepare('DELETE FROM copies WHERE id = ?').run(c.id);
  allineaConteggio(db, c.book_id);
  res.json({ ok: true });
});

module.exports = router;
module.exports.STATI = STATI;
