const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const I = require('../importazione');

// POST /api/importazione/anteprima — multipart: file, formato (auto|goodreads|librarything|malachia|csv)
router.post('/anteprima', (req, res) => {
  const f = req.files?.file;
  if (!f) return res.status(400).json({ error: 'File mancante' });
  try {
    const r = I.anteprima(getDb(), {
      contenuto: f.data.toString('utf8'), nomeFile: f.name, formato: req.body?.formato,
    });
    if (r.errore) return res.status(400).json({ error: r.errore });
    res.json(r);
  } catch (e) {
    res.status(400).json({ error: 'File non leggibile: ' + e.message });
  }
});

// POST /api/importazione/conferma — { token, strategia: salta|aggiorna|crea, decisioni: { riga: azione } }
router.post('/conferma', (req, res) => {
  const r = I.conferma(getDb(), req.body || {});
  if (r.errore) return res.status(410).json({ error: r.errore });
  res.json(r);
});

// GET /api/importazione/storico
// GET /api/importazione/modello.csv — il modello da riempire
router.get('/modello.csv', (req, res) => {
  const fs = require('fs');
  const path = require('path');
  const file = path.join(__dirname, '../../../template_importazione.csv');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="modello_importazione.csv"');
  if (fs.existsSync(file)) return res.send(fs.readFileSync(file));
  res.send('﻿titolo,autore,editore,anno,isbn,lingua,pagine,formato,stato,etichette,note\n');
});

router.get('/storico', (req, res) => {
  const righe = getDb().prepare(`SELECT id, source, filename, total, created, updated, skipped, failed, at
                                   FROM imports ORDER BY at DESC LIMIT 100`).all();
  res.json(righe);
});

// GET /api/importazione/:id — dettaglio con l'esito riga per riga
router.get('/:id', (req, res) => {
  const imp = getDb().prepare('SELECT * FROM imports WHERE id = ?').get(req.params.id);
  if (!imp) return res.status(404).json({ error: 'Importazione non trovata' });
  let report = [];
  try { report = JSON.parse(imp.report || '[]'); } catch {}
  res.json({ ...imp, report });
});

// GET /api/importazione/:id/report.csv
router.get('/:id/report.csv', (req, res) => {
  const imp = getDb().prepare('SELECT * FROM imports WHERE id = ?').get(req.params.id);
  if (!imp) return res.status(404).json({ error: 'Importazione non trovata' });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="importazione_${imp.at.slice(0, 10)}.csv"`);
  res.send(I.reportCsv(imp));
});

module.exports = router;
