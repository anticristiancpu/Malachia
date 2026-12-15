const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const A = require('../arricchimento');

// GET /api/arricchimento — riepilogo dei campi mancanti e stato del giro
router.get('/', (req, res) => {
  const db = getDb();
  res.json({ ...A.riepilogo(db), giro: A.statoGiro() });
});

// POST /api/arricchimento/avvia — { campi, riprova, limite, ids }
router.post('/avvia', (req, res) => {
  const r = A.avviaGiro(getDb(), req.body || {});
  if (!r.ok) return res.status(409).json({ error: r.errore });
  res.json(r.giro);
});

// POST /api/arricchimento/ferma
router.post('/ferma', (req, res) => res.json(A.fermaGiro()));

// GET /api/arricchimento/giro
router.get('/giro', (req, res) => res.json(A.statoGiro()));

// POST /api/arricchimento/libro/:id — completa subito un solo libro
router.post('/libro/:id', async (req, res) => {
  try {
    const r = await A.completaLibro(getDb(), req.params.id, req.body?.campi);
    if (!r.ok) return res.status(404).json({ error: r.errore });
    res.json(r);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/arricchimento/registro?run_id=&limit=
router.get('/registro', (req, res) => {
  const db = getDb();
  const limit = Math.min(parseInt(req.query.limit) || 200, 1000);
  const p = [];
  let where = '1=1';
  if (req.query.run_id) { where = 'l.run_id = ?'; p.push(req.query.run_id); }
  const righe = db.prepare(`SELECT l.*, b.title FROM enrich_log l LEFT JOIN books b ON b.id = l.book_id
                             WHERE ${where} ORDER BY l.id DESC LIMIT ?`).all(...p, limit);
  const giri = db.prepare(`SELECT run_id, COUNT(*) AS campi, COUNT(DISTINCT book_id) AS libri,
                                  MIN(at) AS da, MAX(at) AS a, SUM(undone) AS annullati
                             FROM enrich_log WHERE run_id IS NOT NULL
                            GROUP BY run_id ORDER BY MAX(at) DESC LIMIT 20`).all();
  res.json({ righe, giri });
});

// POST /api/arricchimento/annulla — { run_id } oppure { log_ids }
router.post('/annulla', (req, res) => res.json(A.annulla(getDb(), req.body || {})));

module.exports = router;
