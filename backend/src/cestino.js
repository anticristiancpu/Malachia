/* ══════════════════════════════════════════════════════════════════════════
   Cestino.

   Eliminare un libro non lo cancella più: prima se ne fa una fotografia
   completa (il record, gli autori, le note, le letture, le copie, i posti
   sugli scaffali, i legami con altri libri e con l'ebook) e la si mette nel
   cestino; solo dopo si toglie il record dal catalogo. Così tutte le query
   del resto dell'app continuano a non vederlo, senza doverle cambiare una a
   una, e il ripristino rimette ogni cosa dov'era.
   ══════════════════════════════════════════════════════════════════════════ */
const crypto = require('crypto');

const GIORNI_DEFAULT = 30;

// Tabelle che puntano a un libro con una colonna book_id.
const TABELLE_FIGLIE = [
  'book_authors', 'notes', 'reading_sessions', 'reading_history',
  'shelf_books', 'loans', 'copies',
];

function colonne(db, tabella) {
  try { return new Set(db.prepare(`PRAGMA table_info(${tabella})`).all().map(c => c.name)); }
  catch { return new Set(); }
}

function righe(db, sql, ...p) {
  try { return db.prepare(sql).all(...p); } catch { return []; }
}

/* Fotografia di tutto quello che riguarda un libro. */
function fotografa(db, bookId) {
  const libro = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  if (!libro) return null;
  const figli = {};
  for (const t of TABELLE_FIGLIE) figli[t] = righe(db, `SELECT * FROM ${t} WHERE book_id = ?`, bookId);
  const autori = righe(db, `SELECT a.* FROM authors a JOIN book_authors ba ON ba.author_id = a.id
                             WHERE ba.book_id = ?`, bookId);
  const correlati = righe(db, 'SELECT * FROM related_books WHERE book_id = ? OR related_id = ?', bookId, bookId);
  const ebook = righe(db, 'SELECT id FROM bookorbit_items WHERE book_id = ?', bookId).map(r => r.id);
  return { versione: 1, libro, figli, autori, correlati, ebook };
}

/* Sposta un libro nel cestino. Restituisce la voce creata, o null. */
function cestina(db, bookId) {
  const foto = fotografa(db, bookId);
  if (!foto) return null;
  const nomi = foto.autori.map(a => a.name).join(', ');
  const id = crypto.randomUUID();
  db.transaction(() => {
    db.prepare('INSERT INTO cestino (id, book_id, titolo, autori, dati) VALUES (?,?,?,?,?)')
      .run(id, bookId, foto.libro.title, nomi, JSON.stringify(foto));
    db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
  })();
  return { id, book_id: bookId, titolo: foto.libro.title, autori: nomi };
}

/* Inserisce una riga tenendo solo le colonne che la tabella ha oggi:
   un backup preso prima di una migrazione si ripristina lo stesso. */
function inserisci(db, tabella, riga, { ignora = true } = {}) {
  const cols = colonne(db, tabella);
  const chiavi = Object.keys(riga).filter(k => cols.has(k));
  if (!chiavi.length) return;
  const sql = `INSERT ${ignora ? 'OR IGNORE ' : ''}INTO ${tabella} (${chiavi.join(',')})
               VALUES (${chiavi.map(() => '?').join(',')})`;
  db.prepare(sql).run(...chiavi.map(k => riga[k]));
}

/* Rimette il libro nel catalogo. Ciò che nel frattempo è sparito (uno
   scaffale eliminato, un libro correlato non più presente) si salta. */
function ripristina(db, voceId) {
  const voce = db.prepare('SELECT * FROM cestino WHERE id = ?').get(voceId);
  if (!voce) return { ok: false, errore: 'Voce non trovata nel cestino' };
  const foto = JSON.parse(voce.dati);
  if (db.prepare('SELECT 1 FROM books WHERE id = ?').get(foto.libro.id)) {
    return { ok: false, errore: 'Nel catalogo c\'è già un libro con lo stesso identificativo' };
  }
  const saltati = [];
  db.transaction(() => {
    const libro = { ...foto.libro };
    // un'opera o una sezione del vicinato sparite nel frattempo non vanno richiamate
    if (libro.work_id && !db.prepare('SELECT 1 FROM works WHERE id = ?').get(libro.work_id)) libro.work_id = null;
    if (libro.vic_section_id && !db.prepare('SELECT 1 FROM vic_sections WHERE id = ?').get(libro.vic_section_id)) {
      libro.vic_section_id = null;
    }
    inserisci(db, 'books', libro, { ignora: false });
    for (const a of foto.autori || []) inserisci(db, 'authors', a);
    for (const [t, lista] of Object.entries(foto.figli || {})) {
      for (const r of lista) {
        try { inserisci(db, t, r); }
        catch { saltati.push(t); }
      }
    }
    for (const r of foto.correlati || []) {
      const altro = r.book_id === libro.id ? r.related_id : r.book_id;
      if (db.prepare('SELECT 1 FROM books WHERE id = ?').get(altro)) inserisci(db, 'related_books', r);
    }
    for (const eid of foto.ebook || []) {
      try { db.prepare('UPDATE bookorbit_items SET book_id = ? WHERE id = ? AND book_id IS NULL').run(libro.id, eid); } catch {}
    }
    db.prepare('DELETE FROM cestino WHERE id = ?').run(voceId);
  })();
  return { ok: true, book_id: foto.libro.id, saltati: [...new Set(saltati)] };
}

function giorniDiConservazione(db) {
  try {
    const r = db.prepare("SELECT value FROM settings WHERE key = 'cestinoGiorni'").get();
    const n = r ? parseInt(JSON.parse(r.value)) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : GIORNI_DEFAULT;
  } catch { return GIORNI_DEFAULT; }
}

/* Toglie le voci più vecchie del periodo di conservazione (0 = mai). */
function pulisciScaduti(db) {
  const giorni = giorniDiConservazione(db);
  if (!giorni) return 0;
  try {
    return db.prepare(`DELETE FROM cestino WHERE eliminato_at < datetime('now', ?)`)
      .run(`-${giorni} days`).changes;
  } catch { return 0; }
}

module.exports = { cestina, ripristina, pulisciScaduti, giorniDiConservazione, fotografa };
