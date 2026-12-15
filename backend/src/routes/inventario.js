const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { getDb } = require('../db');
const { normalizzaIsbn } = require('../services/isbn');
const { DOVE_FISICI } = require('../vicinato/profili');

/* ══════════════════════════════════════════════════════════════════════════
   Controllo dell'inventario.

   Si apre una sessione su una zona: uno scaffale fisico, una libreria intera
   o una sezione del buon vicinato. Malachia fissa l'elenco dei libri attesi,
   nell'ordine in cui dovrebbero stare. Poi si passano i libri: leggendo il
   numero d'inventario o l'ISBN, oppure spuntandoli dall'elenco. Ogni lettura
   ha un esito immediato:
     trovato       è dove deve essere
     fuori_posto   esiste, ma il catalogo lo mette in un'altra zona
     doppio        già letto in questa sessione
     sconosciuto   il codice non corrisponde a niente
   Alla chiusura gli attesi mai letti diventano mancanti, e si controlla anche
   l'ordine: dove la sequenza letta rompe quella attesa.
   ══════════════════════════════════════════════════════════════════════════ */

const CARTA = `b.id, b.title, b.year, b.publisher, b.cover_local, b.cover_url, b.cover_palette, b.cover_variant,
  b.isbn13, b.isbn10, b.inventory_number,
  (SELECT GROUP_CONCAT(a.name, ', ') FROM authors a JOIN book_authors ba ON a.id = ba.author_id
    WHERE ba.book_id = b.id AND ba.role = 'author' ORDER BY ba.display_order) AS author_names`;

/* Libri attesi in una zona, nell'ordine giusto. */
function attesi(db, tipo, id) {
  if (tipo === 'scaffale') {
    return db.prepare(`SELECT ${CARTA} FROM shelf_books sb JOIN books b ON b.id = sb.book_id
                        WHERE sb.shelf_id = ? AND ${DOVE_FISICI} ORDER BY sb.position`).all(id);
  }
  if (tipo === 'libreria') {
    return db.prepare(`SELECT ${CARTA} FROM shelf_books sb JOIN shelves s ON s.id = sb.shelf_id
                        JOIN books b ON b.id = sb.book_id
                        WHERE s.library_id = ? AND COALESCE(s.kind,'tematico') = 'fisico' AND ${DOVE_FISICI}
                        ORDER BY s.position, sb.position`).all(id);
  }
  if (tipo === 'sezione') {
    return db.prepare(`SELECT ${CARTA} FROM books b WHERE b.vic_section_id = ? AND ${DOVE_FISICI}
                        ORDER BY b.vic_position`).all(id);
  }
  return [];
}

function nomeZona(db, tipo, id) {
  if (tipo === 'scaffale') return db.prepare('SELECT name FROM shelves WHERE id = ?').get(id)?.name;
  if (tipo === 'libreria') return db.prepare('SELECT name FROM libraries WHERE id = ?').get(id)?.name;
  if (tipo === 'sezione') return db.prepare('SELECT name FROM vic_sections WHERE id = ?').get(id)?.name;
  return null;
}

/* Dove sta un libro secondo il catalogo, per spiegare un "fuori posto". */
function doveDovrebbeStare(db, bookId) {
  const fis = db.prepare(`SELECT s.name, ss.name AS ripiano FROM shelf_books sb JOIN shelves s ON s.id = sb.shelf_id
                           LEFT JOIN shelf_sections ss ON ss.id = sb.section_id
                           WHERE sb.book_id = ? AND COALESCE(s.kind,'tematico') = 'fisico' LIMIT 1`).get(bookId);
  if (fis) return `${fis.name}${fis.ripiano ? ' › ' + fis.ripiano : ''}`;
  const vic = db.prepare('SELECT s.name FROM books b JOIN vic_sections s ON s.id = b.vic_section_id WHERE b.id = ?').get(bookId);
  return vic ? `sezione «${vic.name}»` : 'non collocato';
}

/* Un codice letto: numero d'inventario di una copia (o del record), o ISBN. */
function risolviCodice(db, codice) {
  const c = String(codice || '').trim();
  if (!c) return null;
  const copia = db.prepare('SELECT id, book_id FROM copies WHERE UPPER(inventory_number) = UPPER(?)').get(c);
  if (copia) return { book_id: copia.book_id, copy_id: copia.id };
  const rec = db.prepare('SELECT id FROM books WHERE UPPER(inventory_number) = UPPER(?)').get(c);
  if (rec) return { book_id: rec.id, copy_id: null };
  const isbn = normalizzaIsbn(c);
  if (isbn) {
    const r = db.prepare(`SELECT id FROM books WHERE isbn13 = ? OR (? IS NOT NULL AND isbn10 = ?)
                          ORDER BY added_at LIMIT 1`).get(isbn.isbn13, isbn.isbn10, isbn.isbn10);
    if (r) return { book_id: r.id, copy_id: null };
  }
  // un id di Malachia (QR o etichetta)
  const id = db.prepare('SELECT id FROM books WHERE id = ?').get(c);
  return id ? { book_id: id.id, copy_id: null } : null;
}

function riepilogo(db, sessione) {
  const attesiIds = JSON.parse(sessione.expected || '[]');
  const letture = db.prepare('SELECT * FROM stocktake_scans WHERE stocktake_id = ? ORDER BY id').all(sessione.id);
  const trovati = new Set(letture.filter(l => l.outcome === 'trovato').map(l => l.book_id));
  const conta = { attesi: attesiIds.length, trovati: trovati.size, fuori_posto: 0, doppi: 0, sconosciuti: 0 };
  for (const l of letture) {
    if (l.outcome === 'fuori_posto') conta.fuori_posto++;
    if (l.outcome === 'doppio') conta.doppi++;
    if (l.outcome === 'sconosciuto') conta.sconosciuti++;
  }
  conta.mancanti = attesiIds.filter(id => !trovati.has(id)).length;
  return conta;
}

/* Rotture dell'ordine: si confronta la sequenza letta con quella attesa.
   La sottosequenza più lunga che rispetta l'ordine atteso è "in ordine";
   chi ne resta fuori è stato letto in un posto diverso da quello previsto. */
function rottureOrdine(attesiIds, lettiIds) {
  const rango = new Map(attesiIds.map((id, i) => [id, i]));
  const seq = lettiIds.filter(id => rango.has(id)).map(id => rango.get(id));
  // sottosequenza crescente più lunga (n log n)
  const code = [], da = [], dove = [];
  seq.forEach((v, i) => {
    let lo = 0, hi = code.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (seq[code[m]] < v) lo = m + 1; else hi = m; }
    da[i] = lo > 0 ? code[lo - 1] : -1;
    code[lo] = i; dove[lo] = i;
  });
  const buoni = new Set();
  for (let i = code.length ? code[code.length - 1] : -1; i >= 0; i = da[i]) buoni.add(i);
  const fuori = [];
  seq.forEach((v, i) => { if (!buoni.has(i)) fuori.push(attesiIds[v]); });
  return fuori;
}

// GET /api/inventario/zone — scaffali fisici, librerie e sezioni del vicinato
router.get('/zone', (req, res) => {
  const db = getDb();
  res.json({
    scaffali: db.prepare(`SELECT s.id, s.name, l.name AS libreria,
        (SELECT COUNT(*) FROM shelf_books sb JOIN books b ON b.id = sb.book_id WHERE sb.shelf_id = s.id AND ${DOVE_FISICI}) AS libri
        FROM shelves s LEFT JOIN libraries l ON l.id = s.library_id
        WHERE COALESCE(s.kind,'tematico') = 'fisico' ORDER BY l.position, s.position`).all(),
    librerie: db.prepare('SELECT id, name FROM libraries ORDER BY position').all(),
    sezioni: db.prepare(`SELECT s.id, s.name, (SELECT COUNT(*) FROM books b WHERE b.vic_section_id = s.id) AS libri
        FROM vic_sections s ORDER BY s.position`).all(),
  });
});

// GET /api/inventario — sessioni
router.get('/', (req, res) => {
  const db = getDb();
  const sessioni = db.prepare('SELECT * FROM stocktakes ORDER BY opened_at DESC LIMIT 100').all()
    .map(s => ({ ...s, expected: undefined, zona: nomeZona(db, s.scope_type, s.scope_id), conteggi: riepilogo(db, s) }));
  res.json(sessioni);
});

// POST /api/inventario — { scope_type, scope_id, name }
router.post('/', (req, res) => {
  const db = getDb();
  const { scope_type, scope_id } = req.body || {};
  if (!['scaffale', 'libreria', 'sezione'].includes(scope_type) || !scope_id) {
    return res.status(400).json({ error: 'Zona non valida' });
  }
  const zona = nomeZona(db, scope_type, scope_id);
  if (!zona) return res.status(404).json({ error: 'Zona non trovata' });
  const lista = attesi(db, scope_type, scope_id).map(l => l.id);
  const id = crypto.randomUUID();
  const nome = (req.body.name || '').trim() || `${zona} — ${new Date().toLocaleDateString('it-IT')}`;
  db.prepare('INSERT INTO stocktakes (id, name, scope_type, scope_id, expected) VALUES (?,?,?,?,?)')
    .run(id, nome, scope_type, scope_id, JSON.stringify(lista));
  res.status(201).json({ id });
});

// GET /api/inventario/:id — sessione con attesi, letture e rapporto
router.get('/:id', (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Sessione non trovata' });
  const attesiIds = JSON.parse(s.expected || '[]');
  const libri = new Map();
  if (attesiIds.length) {
    for (const r of db.prepare(`SELECT ${CARTA} FROM books b WHERE b.id IN (${attesiIds.map(() => '?').join(',')})`).all(...attesiIds)) {
      libri.set(r.id, r);
    }
  }
  const letture = db.prepare(`SELECT sc.*, b.title, (SELECT GROUP_CONCAT(a.name, ', ') FROM authors a
      JOIN book_authors ba ON a.id = ba.author_id WHERE ba.book_id = b.id AND ba.role = 'author') AS author_names
      FROM stocktake_scans sc LEFT JOIN books b ON b.id = sc.book_id WHERE sc.stocktake_id = ? ORDER BY sc.id`).all(s.id)
    .map(l => l.outcome === 'fuori_posto' ? { ...l, dovrebbe_stare: doveDovrebbeStare(db, l.book_id) } : l);
  const trovati = new Set(letture.filter(l => l.outcome === 'trovato').map(l => l.book_id));
  const elenco = attesiIds.map((id, i) => ({ ...(libri.get(id) || { id, title: '(eliminato)' }), ordine: i + 1, trovato: trovati.has(id) }));
  const ordineLetto = letture.filter(l => l.outcome === 'trovato').map(l => l.book_id);
  const fuoriOrdine = new Set(rottureOrdine(attesiIds, ordineLetto));
  res.json({
    ...s, expected: undefined,
    zona: nomeZona(db, s.scope_type, s.scope_id),
    conteggi: riepilogo(db, s),
    attesi: elenco.map(e => ({ ...e, fuori_ordine: fuoriOrdine.has(e.id) })),
    letture,
  });
});

/* Registra una lettura (codice) o una spunta (book_id). */
function registra(db, s, { codice, book_id }) {
  const attesiIds = JSON.parse(s.expected || '[]');
  let trovato = book_id ? { book_id, copy_id: null } : risolviCodice(db, codice);
  let esito;
  if (!trovato) esito = 'sconosciuto';
  else if (db.prepare("SELECT 1 FROM stocktake_scans WHERE stocktake_id = ? AND book_id = ? AND outcome IN ('trovato','fuori_posto')")
             .get(s.id, trovato.book_id)) esito = 'doppio';
  else if (attesiIds.includes(trovato.book_id)) esito = 'trovato';
  else esito = 'fuori_posto';
  const r = db.prepare('INSERT INTO stocktake_scans (stocktake_id, code, book_id, copy_id, outcome) VALUES (?,?,?,?,?)')
    .run(s.id, codice || null, trovato?.book_id || null, trovato?.copy_id || null, esito);
  const libro = trovato ? db.prepare('SELECT id, title FROM books WHERE id = ?').get(trovato.book_id) : null;
  return {
    id: r.lastInsertRowid, esito, libro,
    dovrebbe_stare: esito === 'fuori_posto' ? doveDovrebbeStare(db, trovato.book_id) : null,
  };
}

// POST /api/inventario/:id/leggi — { codice } oppure { book_id }
router.post('/:id/leggi', (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Sessione non trovata' });
  if (s.status !== 'aperta') return res.status(409).json({ error: 'La sessione è chiusa' });
  const r = registra(db, s, req.body || {});
  res.json({ ...r, conteggi: riepilogo(db, s) });
});

// POST /api/inventario/:id/elenco — { codici: [...] } da un file o da un lettore offline
router.post('/:id/elenco', (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(req.params.id);
  if (!s || s.status !== 'aperta') return res.status(409).json({ error: 'Sessione non aperta' });
  const codici = (req.body?.codici || []).map(c => String(c).trim()).filter(Boolean);
  const esiti = {};
  db.transaction(() => { for (const c of codici) { const r = registra(db, s, { codice: c }); esiti[r.esito] = (esiti[r.esito] || 0) + 1; } })();
  res.json({ letti: codici.length, esiti, conteggi: riepilogo(db, s) });
});

// DELETE /api/inventario/:id/letture/:scanId — annulla una lettura sbagliata
router.delete('/:id/letture/:scanId', (req, res) => {
  getDb().prepare('DELETE FROM stocktake_scans WHERE id = ? AND stocktake_id = ?').run(req.params.scanId, req.params.id);
  res.json({ ok: true });
});

// POST /api/inventario/:id/chiudi — { segna_mancanti: bool }
router.post('/:id/chiudi', (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Sessione non trovata' });
  let segnate = 0;
  db.transaction(() => {
    if (req.body?.segna_mancanti) {
      const attesiIds = JSON.parse(s.expected || '[]');
      const trovati = new Set(db.prepare("SELECT book_id FROM stocktake_scans WHERE stocktake_id = ? AND outcome = 'trovato'")
        .all(s.id).map(r => r.book_id));
      const upd = db.prepare("UPDATE copies SET stato = 'mancante', updated_at = datetime('now') WHERE book_id = ? AND stato = 'presente'");
      for (const id of attesiIds) if (!trovati.has(id)) segnate += upd.run(id).changes;
    }
    db.prepare("UPDATE stocktakes SET status = 'chiusa', closed_at = datetime('now') WHERE id = ?").run(s.id);
  })();
  res.json({ ok: true, copie_segnate: segnate });
});

// POST /api/inventario/:id/riapri
router.post('/:id/riapri', (req, res) => {
  getDb().prepare("UPDATE stocktakes SET status = 'aperta', closed_at = NULL WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// DELETE /api/inventario/:id
router.delete('/:id', (req, res) => {
  getDb().prepare('DELETE FROM stocktakes WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// GET /api/inventario/:id/rapporto.csv
router.get('/:id/rapporto.csv', (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Sessione non trovata' });
  const attesiIds = JSON.parse(s.expected || '[]');
  const letture = db.prepare('SELECT * FROM stocktake_scans WHERE stocktake_id = ? ORDER BY id').all(s.id);
  const trovati = new Set(letture.filter(l => l.outcome === 'trovato').map(l => l.book_id));
  const titolo = id => db.prepare('SELECT title FROM books WHERE id = ?').get(id)?.title || '';
  const esc = v => { const x = String(v ?? ''); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const righe = [['esito', 'titolo', 'codice', 'dove dovrebbe stare']];
  for (const id of attesiIds) if (!trovati.has(id)) righe.push(['mancante', titolo(id), '', '']);
  for (const l of letture) {
    if (l.outcome === 'trovato') continue;
    righe.push([l.outcome, l.book_id ? titolo(l.book_id) : '', l.code || '', l.outcome === 'fuori_posto' ? doveDovrebbeStare(db, l.book_id) : '']);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="inventario_${s.opened_at.slice(0, 10)}.csv"`);
  res.send('﻿' + righe.map(r => r.map(esc).join(',')).join('\n'));
});

module.exports = router;
