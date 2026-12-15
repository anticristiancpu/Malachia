const express = require('express');
const router = express.Router();
const { getDb } = require('../db');
const { ripristina, pulisciScaduti, giorniDiConservazione } = require('../cestino');

// GET /api/cestino — le voci, dalla più recente
router.get('/', (req, res) => {
  const db = getDb();
  pulisciScaduti(db);
  const voci = db.prepare(`SELECT id, book_id, titolo, autori, eliminato_at, dati FROM cestino
                            ORDER BY eliminato_at DESC`).all().map(v => {
    let extra = {};
    try {
      const d = JSON.parse(v.dati);
      extra = {
        cover_local: d.libro?.cover_local || null,
        cover_url: d.libro?.cover_url || null,
        year: d.libro?.year || null,
        publisher: d.libro?.publisher || null,
        note: d.figli?.notes?.length || 0,
        copie: d.figli?.copies?.length || 0,
      };
    } catch {}
    const { dati, ...resto } = v;
    return { ...resto, ...extra };
  });
  res.json({ voci, giorni: giorniDiConservazione(db) });
});

// POST /api/cestino/:id/ripristina
router.post('/:id/ripristina', (req, res) => {
  const esito = ripristina(getDb(), req.params.id);
  if (!esito.ok) return res.status(409).json({ error: esito.errore });
  res.json(esito);
});

// DELETE /api/cestino/:id — elimina definitivamente una voce
router.delete('/:id', (req, res) => {
  const n = getDb().prepare('DELETE FROM cestino WHERE id = ?').run(req.params.id).changes;
  res.json({ eliminati: n });
});

// DELETE /api/cestino — svuota tutto
router.delete('/', (req, res) => {
  const n = getDb().prepare('DELETE FROM cestino').run().changes;
  res.json({ eliminati: n });
});

module.exports = router;
