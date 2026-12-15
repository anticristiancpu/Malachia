const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '../../../.env') });

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../../../data/malachia.db');

// Versione dello schema. Va alzata di uno ogni volta che si aggiunge una
// migrazione: è questo numero a dire se c'è davvero qualcosa da applicare,
// e quindi se serve un backup prima di toccare il database.
const VERSIONE_SCHEMA = 9;

// Quante copie di sicurezza tenere accanto al database.
const BACKUP_DA_TENERE = 5;

/* Copia il database accanto a sé stesso, con data e ora nel nome, e tiene
   solo le ultime BACKUP_DA_TENERE. Solleva se non ci riesce: senza una copia
   buona le migrazioni non devono partire. */
function backupPrimaDelleMigrazioni(versioneAttuale) {
  const ora = new Date();
  const p = (n, c = 2) => String(n).padStart(c, '0');
  const stampo = `${ora.getFullYear()}${p(ora.getMonth() + 1)}${p(ora.getDate())}`
               + `-${p(ora.getHours())}${p(ora.getMinutes())}${p(ora.getSeconds())}`;
  const destinazione = `${DB_PATH}.backup-${stampo}`;

  // Il WAL va riversato nel file principale, altrimenti la copia è parziale.
  db.pragma('wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(DB_PATH, destinazione);

  const copiato = fs.statSync(destinazione).size;
  if (copiato === 0) throw new Error('la copia risulta vuota');
  console.log(`  ✦ Backup prima delle migrazioni: ${path.basename(destinazione)}`
            + ` (${(copiato / 1048576).toFixed(1)} MB, schema ${versioneAttuale} → ${VERSIONE_SCHEMA})`);

  // Via le copie più vecchie, tenendo le ultime per nome (il nome è cronologico).
  try {
    const cartella = path.dirname(DB_PATH);
    const prefisso = `${path.basename(DB_PATH)}.backup-`;
    // Solo i backup veri: un eventuale -wal accanto a una copia non va contato
    // come se fosse una copia a sé, altrimenti la rotazione sbaglia i conti.
    // Solo i backup veri: il nome finisce con AAAAMMGG-HHMMSS e basta. Un
    // eventuale -wal accanto a una copia non deve contare come una copia a sé,
    // altrimenti la rotazione sbaglia i conti e ne tiene meno di cinque.
    const stampoValido = (f) => {
      const coda = f.slice(prefisso.length);
      return coda.length === 15 && coda[8] === '-'
          && /^[0-9]+$/.test(coda.slice(0, 8))
          && /^[0-9]+$/.test(coda.slice(9));
    };
    const vecchie = fs.readdirSync(cartella)
      .filter(f => f.startsWith(prefisso) && stampoValido(f))
      .sort()
      .slice(0, -BACKUP_DA_TENERE);
    for (const f of vecchie) fs.unlinkSync(path.join(cartella, f));
    if (vecchie.length) console.log(`  ✦ Rimosse ${vecchie.length} copie più vecchie`);
  } catch (e) {
    // Non essere riusciti a fare pulizia non è un motivo per fermarsi.
    console.warn('  Copie vecchie non rimosse:', e.message);
  }
}

let db;

function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  initSchema();
  return db;
}

function initSchema() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');
  // Run each statement
  const stmts = schema.split(';').map(s => s.trim()).filter(Boolean);
  for (const stmt of stmts) {
    try {
      db.exec(stmt + ';');
    } catch (e) {
      if (!e.message.includes('already exists')) {
        console.warn('Schema warning:', e.message.slice(0, 100));
      }
    }
  }
  const versione = db.pragma('user_version', { simple: true });
  if (versione >= VERSIONE_SCHEMA) return;   // niente da applicare: non si tocca niente

  // Un database appena creato non ha niente da salvare.
  const daSalvare = db.prepare('SELECT COUNT(*) AS n FROM books').get().n > 0;
  if (daSalvare) {
    try {
      backupPrimaDelleMigrazioni(versione);
    } catch (e) {
      console.error('');
      console.error('  ✗ Backup del database non riuscito:', e.message);
      console.error(`    File: ${DB_PATH}`);
      console.error("    Le migrazioni NON sono state applicate: il database e' rimasto");
      console.error("    com'era. Libera spazio o correggi i permessi sulla cartella,");
      console.error('    poi riavvia.');
      console.error('');
      throw new Error('migrazioni interrotte: backup del database non riuscito');
    }
  }

  runMigrations();
  if (versione < 8) convertiInFila();
  if (versione < 9) creaCopieIniziali();
  db.pragma(`user_version = ${VERSIONE_SCHEMA}`);
}

/* Schema 9: ogni volume fisico ha la sua scheda.
   Per ogni record cartaceo nascono tante copie quante ne diceva copies_owned.
   La prima eredita numero d'inventario e dati da collezionista del record,
   così niente di quello che era già scritto va perso; le altre partono vuote
   con un numero d'inventario nuovo. Gli ebook non hanno copie fisiche. */
function creaCopieIniziali() {
  const crypto = require('crypto');
  const { nuovoInventario } = require('./inventario');
  const libri = db.prepare(`
    SELECT * FROM books
     WHERE COALESCE(item_type,'cartaceo') = 'cartaceo' AND COALESCE(format,'') <> 'ebook'
       AND status <> 'wishlist'
       AND NOT EXISTS (SELECT 1 FROM copies c WHERE c.book_id = books.id)
  `).all();
  const ins = db.prepare(`INSERT INTO copies (
      id, book_id, numero, inventory_number, condition, spine_condition, binding_condition,
      foxing, underlinings, missing_pages, smell_notes, provenance, previous_owners,
      ex_libris, stamps, manuscript_notes, inscriptions, signed, acquisition, purchase_date,
      price, market_value, insurance_value, for_sale, asking_price)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insVuota = db.prepare('INSERT INTO copies (id, book_id, numero, inventory_number) VALUES (?,?,?,?)');
  db.transaction(() => {
    for (const b of libri) {
      ins.run(crypto.randomUUID(), b.id, 1, b.inventory_number || nuovoInventario(db),
        b.condition, b.spine_condition, b.binding_condition,
        b.foxing || 0, b.underlinings || 0, b.missing_pages || 0, b.smell_notes, b.provenance,
        b.previous_owners, b.ex_libris, b.stamps, b.manuscript_notes, b.inscriptions || '[]',
        b.signed || 0, b.acquisition, b.purchase_date, b.price, b.market_value,
        b.insurance_value, b.for_sale || 0, b.asking_price);
      const n = Math.max(1, parseInt(b.copies_owned) || 1);
      for (let i = 2; i <= n; i++) insVuota.run(crypto.randomUUID(), b.id, i, nuovoInventario(db));
    }
  })();
  if (libri.length) console.log(`  ✦ Schede copia create per ${libri.length} libri`);
}

/* Schema 8: le sezioni diventano etichette nella fila dei libri.
   Prima ogni sezione aveva le sue posizioni e i libri le sue; ora libri ed
   etichette stanno nello stesso spazio, e un libro appartiene all'ultima
   etichetta che lo precede. Qui si riscrive ogni scaffale conservando
   l'ordine in cui lo si vedeva.

   I "nuovi arrivi" diventano la testa della fila. Se però erano stati
   spostati apposta in mezzo alle sezioni, quella scelta si rispetta: al loro
   posto nasce un'etichetta vera con lo stesso nome, e la testa resta vuota. */
function convertiInFila() {
  const crypto = require('crypto');
  const scaffali = db.prepare('SELECT id, base_position, base_label FROM shelves').all();
  const updL = db.prepare('UPDATE shelf_books SET position = ?, section_id = ? WHERE shelf_id = ? AND book_id = ?');
  const updE = db.prepare('UPDATE shelf_sections SET position = ? WHERE id = ?');
  const insE = db.prepare('INSERT INTO shelf_sections (id, shelf_id, name, position) VALUES (?,?,?,?)');
  const libriDi = db.prepare(`SELECT book_id FROM shelf_books WHERE shelf_id = ? AND section_id IS ?
                               ORDER BY position IS NULL, position`);

  db.transaction(() => {
    for (const sc of scaffali) {
      const sezioni = db.prepare(`SELECT id, position FROM shelf_sections WHERE shelf_id = ?
                                  ORDER BY position IS NULL, position, created_at`).all(sc.id);
      // mai spostati: i nuovi arrivi vanno in testa, come nel modello nuovo
      const base = { id: null, position: sc.base_position ?? -Infinity };
      const etichette = [...sezioni, base].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      const libriBase = libriDi.all(sc.id, null);
      let k = 0;
      const prossima = () => (++k) * 10;

      etichette.forEach((e, i) => {
        if (e.id === null) {
          if (!libriBase.length) return;
          if (i === 0) {                       // in testa: restano senza etichetta
            libriBase.forEach(b => updL.run(prossima(), null, sc.id, b.book_id));
            return;
          }
          const nuova = crypto.randomUUID();   // in mezzo: un'etichetta vera al loro posto
          insE.run(nuova, sc.id, sc.base_label || 'Nuovi arrivi', prossima());
          libriBase.forEach(b => updL.run(prossima(), nuova, sc.id, b.book_id));
          db.prepare('UPDATE shelves SET base_hidden = 1 WHERE id = ?').run(sc.id);
          return;
        }
        updE.run(prossima(), e.id);
        libriDi.all(sc.id, e.id).forEach(b => updL.run(prossima(), e.id, sc.id, b.book_id));
      });
    }
  })();
}

function runMigrations() {
  // Aggiungi colonne mancanti alle tabelle esistenti (ALTER TABLE è idempotente con try/catch)
  const migrations = [
    'ALTER TABLE shelves ADD COLUMN cover_url TEXT',
    'ALTER TABLE shelves ADD COLUMN subtitle TEXT',
    'ALTER TABLE shelves ADD COLUMN description TEXT',
    "ALTER TABLE shelves ADD COLUMN shelf_type TEXT DEFAULT 'custom'",
    'ALTER TABLE shelves ADD COLUMN public INTEGER DEFAULT 0',
    'ALTER TABLE shelves ADD COLUMN share_token TEXT',
    'ALTER TABLE books ADD COLUMN inventory_number TEXT',
    'ALTER TABLE books ADD COLUMN volumes_count INTEGER DEFAULT 1',
    'ALTER TABLE books ADD COLUMN copies_owned INTEGER DEFAULT 1',
    // Sistema di collocazione: "<era>/<periodo>[/<disciplina>]" o "trasversale/<voce>"
    'ALTER TABLE books ADD COLUMN placement_id TEXT',
    'ALTER TABLE books ADD COLUMN placement_at TEXT',
    'CREATE INDEX IF NOT EXISTS idx_books_placement ON books(placement_id)',
    // ─── Scaffali virtuali ───
    // L'ordine e i raggruppamenti stavano nel localStorage del browser: li
    // portiamo nel database, così sopravvivono al cambio di dispositivo e
    // finiscono nei backup. Posizioni distanziate (10, 20, 30...) per poter
    // inserire in mezzo senza rinumerare lo scaffale.
    'ALTER TABLE shelf_books ADD COLUMN position REAL',
    'ALTER TABLE shelf_books ADD COLUMN section_id TEXT',
    "ALTER TABLE shelves ADD COLUMN kind TEXT DEFAULT 'tematico'",
    `CREATE TABLE IF NOT EXISTS shelf_sections (
       id TEXT PRIMARY KEY,
       shelf_id TEXT REFERENCES shelves(id) ON DELETE CASCADE,
       name TEXT,
       position REAL,
       created_at TEXT DEFAULT (datetime('now'))
     )`,
    'CREATE INDEX IF NOT EXISTS idx_shelf_books_book ON shelf_books(book_id)',
    'CREATE INDEX IF NOT EXISTS idx_shelf_sections_shelf ON shelf_sections(shelf_id)',

    // ─── Tipo del record ───
    // item_type è il tipo autoritativo (cartaceo / ebook / opera); format
    // resta il tipo di rilegatura. Il default riempie i record esistenti,
    // che sono tutti cartacei.
    "ALTER TABLE books ADD COLUMN item_type TEXT DEFAULT 'cartaceo'",
    // Riferimenti al gestore ebook, neutri rispetto al prodotto usato
    'ALTER TABLE books ADD COLUMN ebook_server TEXT',
    'ALTER TABLE books ADD COLUMN ebook_external_id TEXT',
    'ALTER TABLE books ADD COLUMN ebook_url TEXT',
    // Opere d'arte
    'ALTER TABLE books ADD COLUMN artwork_place TEXT',
    'ALTER TABLE books ADD COLUMN artwork_date TEXT',
    'ALTER TABLE books ADD COLUMN artwork_technique TEXT',
    'ALTER TABLE books ADD COLUMN artwork_image TEXT',
    'CREATE INDEX IF NOT EXISTS idx_books_item_type ON books(item_type)',

    // "Nuovi acquisti" non fa più parte della collocazione: quei volumi tornano da collocare
    "UPDATE books SET placement_id = NULL WHERE placement_id = 'nuovi-acquisti'",

    // Specchio locale del gestore ebook esterno (BookOrbit). È di sola lettura:
    // viene riempito dalla sincronizzazione e non torna mai indietro al server.
    // Non contiene indirizzi completi: i link si costruiscono al momento.
    `CREATE TABLE IF NOT EXISTS bookorbit_items (
       id INTEGER PRIMARY KEY,
       title TEXT,
       subtitle TEXT,
       authors TEXT,
       publisher TEXT,
       year INTEGER,
       isbn13 TEXT,
       isbn10 TEXT,
       language TEXT,
       pages INTEGER,
       series_name TEXT,
       series_index TEXT,
       genres TEXT,
       library_name TEXT,
       file_id INTEGER,
       file_format TEXT,
       has_cover INTEGER DEFAULT 0,
       remote_updated_at TEXT,
       book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
       stato TEXT DEFAULT 'da_vedere',
       visto_at TEXT,
       created_at TEXT DEFAULT (datetime('now')),
       updated_at TEXT DEFAULT (datetime('now'))
     )`,
    'CREATE INDEX IF NOT EXISTS idx_bookorbit_book ON bookorbit_items(book_id)',
    'CREATE INDEX IF NOT EXISTS idx_bookorbit_stato ON bookorbit_items(stato)',
    'CREATE INDEX IF NOT EXISTS idx_bookorbit_isbn13 ON bookorbit_items(isbn13)',

    // L'indice full-text non è mai stato interrogato: la ricerca usa LIKE.
    // Lo eliminiamo invece di continuare a tenerlo allineato.
    'DROP TABLE IF EXISTS books_fts',

    // Come si guarda uno scaffale: a elenco o a mensola, e quanto grandi le
    // copertine. Sono preferenze di ciascuno scaffale, non del browser.
    "ALTER TABLE shelves ADD COLUMN view_mode TEXT DEFAULT 'elenco'",
    'ALTER TABLE shelves ADD COLUMN cover_height INTEGER DEFAULT 130',

    // Librerie: un raggruppamento sopra gli scaffali. Uno scaffale può non
    // appartenere a nessuna: resta fra quelli non assegnati.
    `CREATE TABLE IF NOT EXISTS libraries (
       id TEXT PRIMARY KEY,
       name TEXT,
       position REAL,
       created_at TEXT DEFAULT (datetime('now'))
     )`,
    'ALTER TABLE shelves ADD COLUMN library_id TEXT REFERENCES libraries(id) ON DELETE SET NULL',
    'ALTER TABLE shelves ADD COLUMN position REAL',
    'CREATE INDEX IF NOT EXISTS idx_shelves_library ON shelves(library_id)',

    // L'etichetta dei record senza sezione: si può rinominare e spostare come
    // le altre, pur non essendo una sezione vera.
    'ALTER TABLE shelves ADD COLUMN base_label TEXT',
    'ALTER TABLE shelves ADD COLUMN base_position REAL',

    // Mostrare o nascondere gli ebook sullo scaffale
    'ALTER TABLE shelves ADD COLUMN show_ebooks INTEGER DEFAULT 1',

    // La mensola diventa il modo predefinito di guardare uno scaffale
    "UPDATE shelves SET view_mode = 'mensola' WHERE COALESCE(view_mode,'') IN ('', 'elenco')",

    // Il ripiano dei nuovi arrivi si può togliere da uno scaffale
    'ALTER TABLE shelves ADD COLUMN base_hidden INTEGER DEFAULT 0',

    // ─── Schema 9 ───────────────────────────────────────────────────────

    // Cestino: un record eliminato vi resta per intero (con note, letture,
    // copie, posti sugli scaffali) finché non lo si ripristina o lo si svuota.
    `CREATE TABLE IF NOT EXISTS cestino (
       id TEXT PRIMARY KEY,
       book_id TEXT,
       titolo TEXT,
       autori TEXT,
       dati TEXT NOT NULL,
       eliminato_at TEXT DEFAULT (datetime('now'))
     )`,

    // Opere: più edizioni e traduzioni dello stesso testo sotto un'unica voce.
    `CREATE TABLE IF NOT EXISTS works (
       id TEXT PRIMARY KEY,
       title TEXT NOT NULL,
       original_title TEXT,
       author TEXT,
       original_language TEXT,
       year INTEGER,
       notes TEXT,
       sbn_uniform_title TEXT,
       created_at TEXT DEFAULT (datetime('now')),
       updated_at TEXT DEFAULT (datetime('now'))
     )`,
    'ALTER TABLE books ADD COLUMN work_id TEXT REFERENCES works(id) ON DELETE SET NULL',
    // originale | traduzione | nuova_edizione | edizione_critica | adattamento | antologia
    'ALTER TABLE books ADD COLUMN work_relation TEXT',
    'CREATE INDEX IF NOT EXISTS idx_books_work ON books(work_id)',

    // Copie fisiche: ogni volume con inventario, stato e storia propri.
    `CREATE TABLE IF NOT EXISTS copies (
       id TEXT PRIMARY KEY,
       book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
       numero INTEGER DEFAULT 1,
       inventory_number TEXT,
       stato TEXT DEFAULT 'presente',
       condition TEXT,
       spine_condition TEXT,
       binding_condition TEXT,
       foxing INTEGER DEFAULT 0,
       underlinings INTEGER DEFAULT 0,
       missing_pages INTEGER DEFAULT 0,
       smell_notes TEXT,
       provenance TEXT,
       previous_owners TEXT,
       ex_libris TEXT,
       stamps TEXT,
       manuscript_notes TEXT,
       inscriptions TEXT DEFAULT '[]',
       signed INTEGER DEFAULT 0,
       acquisition TEXT,
       supplier TEXT,
       purchase_date TEXT,
       price REAL,
       market_value REAL,
       insurance_value REAL,
       for_sale INTEGER DEFAULT 0,
       asking_price REAL,
       notes TEXT,
       created_at TEXT DEFAULT (datetime('now')),
       updated_at TEXT DEFAULT (datetime('now'))
     )`,
    'CREATE INDEX IF NOT EXISTS idx_copies_book ON copies(book_id)',
    'CREATE INDEX IF NOT EXISTS idx_copies_inventory ON copies(inventory_number)',

    // Catalogazione: Dewey, soggetti e collana, presi da SBN o scritti a mano
    'ALTER TABLE books ADD COLUMN dewey TEXT',
    'ALTER TABLE books ADD COLUMN dewey_label TEXT',
    "ALTER TABLE books ADD COLUMN subjects TEXT DEFAULT '[]'",
    'ALTER TABLE books ADD COLUMN collana TEXT',
    'ALTER TABLE books ADD COLUMN sbn_bid TEXT',
    'ALTER TABLE books ADD COLUMN uniform_title TEXT',
    'ALTER TABLE books ADD COLUMN height_cm REAL',
    'ALTER TABLE books ADD COLUMN enriched_at TEXT',
    // categorie di Google Books e Open Library, tenute a parte dai soggetti SBN
    "ALTER TABLE books ADD COLUMN ext_subjects TEXT DEFAULT '[]'",
    'CREATE INDEX IF NOT EXISTS idx_books_dewey ON books(dewey)',
    'CREATE INDEX IF NOT EXISTS idx_books_isbn10 ON books(isbn10)',

    // Registro del completamento automatico: ogni campo riempito, da dove e
    // quando, così si può controllare e, se serve, annullare.
    `CREATE TABLE IF NOT EXISTS enrich_log (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       book_id TEXT,
       field TEXT,
       old_value TEXT,
       new_value TEXT,
       source TEXT,
       run_id TEXT,
       undone INTEGER DEFAULT 0,
       at TEXT DEFAULT (datetime('now'))
     )`,
    'CREATE INDEX IF NOT EXISTS idx_enrich_log_book ON enrich_log(book_id)',

    // Storico delle importazioni, con gli errori riga per riga
    `CREATE TABLE IF NOT EXISTS imports (
       id TEXT PRIMARY KEY,
       source TEXT,
       filename TEXT,
       total INTEGER DEFAULT 0,
       created INTEGER DEFAULT 0,
       updated INTEGER DEFAULT 0,
       skipped INTEGER DEFAULT 0,
       failed INTEGER DEFAULT 0,
       report TEXT DEFAULT '[]',
       at TEXT DEFAULT (datetime('now'))
     )`,
    'ALTER TABLE books ADD COLUMN import_id TEXT',

    // Buon vicinato: un'unica fila per tutta la biblioteca, divisa in
    // sezioni che nascono dove l'affinità fra vicini si interrompe.
    `CREATE TABLE IF NOT EXISTS vic_sections (
       id TEXT PRIMARY KEY,
       name TEXT,
       name_locked INTEGER DEFAULT 0,
       position REAL,
       terms TEXT DEFAULT '[]',
       created_at TEXT DEFAULT (datetime('now'))
     )`,
    'ALTER TABLE books ADD COLUMN vic_section_id TEXT',
    'ALTER TABLE books ADD COLUMN vic_position REAL',
    'ALTER TABLE books ADD COLUMN vic_pinned INTEGER DEFAULT 0',
    'ALTER TABLE books ADD COLUMN vic_reason TEXT',
    'CREATE INDEX IF NOT EXISTS idx_books_vic ON books(vic_position)',
    `CREATE TABLE IF NOT EXISTS vic_moves (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       book_id TEXT,
       from_section TEXT,
       to_section TEXT,
       left_id TEXT,
       right_id TEXT,
       reason TEXT,
       origin TEXT DEFAULT 'manuale',
       at TEXT DEFAULT (datetime('now'))
     )`,
    'CREATE INDEX IF NOT EXISTS idx_vic_moves_book ON vic_moves(book_id)',
    // Wikidata degli autori: movimento, ambito di lavoro, influenze
    'ALTER TABLE authors ADD COLUMN wikidata_id TEXT',
    "ALTER TABLE authors ADD COLUMN wikidata_props TEXT DEFAULT '[]'",
    'ALTER TABLE authors ADD COLUMN wikidata_at TEXT',
    // larghezza utile di un ripiano, per versare la fila negli scaffali veri
    'ALTER TABLE shelf_sections ADD COLUMN width_cm REAL',
    'ALTER TABLE shelves ADD COLUMN base_width_cm REAL',

    // Controllo dell'inventario
    `CREATE TABLE IF NOT EXISTS stocktakes (
       id TEXT PRIMARY KEY,
       name TEXT,
       scope_type TEXT,
       scope_id TEXT,
       status TEXT DEFAULT 'aperta',
       expected TEXT DEFAULT '[]',
       notes TEXT,
       opened_at TEXT DEFAULT (datetime('now')),
       closed_at TEXT
     )`,
    `CREATE TABLE IF NOT EXISTS stocktake_scans (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       stocktake_id TEXT REFERENCES stocktakes(id) ON DELETE CASCADE,
       code TEXT,
       book_id TEXT,
       copy_id TEXT,
       outcome TEXT,
       at TEXT DEFAULT (datetime('now'))
     )`,
    'CREATE INDEX IF NOT EXISTS idx_scans_stocktake ON stocktake_scans(stocktake_id)',
  ];
  for (const m of migrations) {
    try { db.exec(m); } catch {}
  }

  // Posizioni mancanti negli scaffali: assegnate in ordine di inserimento e
  // distanziate di 10, così resta spazio per intercalare senza rinumerare.
  try {
    const senzaPosizione = db.prepare(
      'SELECT shelf_id, book_id FROM shelf_books WHERE position IS NULL ORDER BY shelf_id, added_at'
    ).all();
    if (senzaPosizione.length) {
      const upd = db.prepare('UPDATE shelf_books SET position = ? WHERE shelf_id = ? AND book_id = ?');
      const contatore = {};
      db.transaction(righe => {
        for (const r of righe) {
          contatore[r.shelf_id] = (contatore[r.shelf_id] || 0) + 10;
          upd.run(contatore[r.shelf_id], r.shelf_id, r.book_id);
        }
      })(senzaPosizione);
    }
  } catch {}

  // Ordine degli scaffali: chi non ce l'ha lo prende in ordine alfabetico,
  // distanziato di 10 così resta spazio per intercalare senza rinumerare.
  try {
    const senza = db.prepare(
      'SELECT id FROM shelves WHERE position IS NULL ORDER BY name COLLATE NOCASE'
    ).all();
    if (senza.length) {
      const massimo = db.prepare('SELECT COALESCE(MAX(position), 0) AS m FROM shelves').get().m;
      const upd = db.prepare('UPDATE shelves SET position = ? WHERE id = ?');
      db.transaction(righe => {
        righe.forEach((r, i) => upd.run(massimo + (i + 1) * 10, r.id));
      })(senza);
    }
  } catch {}

  // Tipo del record: nessuno resta senza, e un ebook segnato solo nella
  // rilegatura viene riconosciuto anche come tipo.
  try { db.exec("UPDATE books SET item_type = 'cartaceo' WHERE item_type IS NULL OR item_type = ''"); } catch {}
  try { db.exec("UPDATE books SET item_type = 'ebook' WHERE format = 'ebook' AND COALESCE(item_type,'') <> 'ebook'"); } catch {}

  // Ricalcola name_sort con l'algoritmo aggiornato (particelle nobiliari)
  try {
    const PARTICLES = new Set([
      'de', 'di', 'del', 'della', 'degli', 'dei', "de'", "d'",
      'van', 'von', 'le', 'la', 'du', 'des', 'ten', 'ter', 'lo', 'al', 'el',
    ]);
    function sortName(name) {
      const parts = name.trim().split(/\s+/);
      if (parts.length === 1) return name.toLowerCase();
      let start = parts.length - 1;
      for (let i = parts.length - 2; i >= 1; i--) {
        if (PARTICLES.has(parts[i].toLowerCase())) start = i; else break;
      }
      return `${parts.slice(start).join(' ')}, ${parts.slice(0, start).join(' ')}`.toLowerCase();
    }
    const authors = db.prepare('SELECT id, name FROM authors').all();
    const upd = db.prepare('UPDATE authors SET name_sort = ? WHERE id = ?');
    for (const a of authors) upd.run(sortName(a.name), a.id);
  } catch {}

  // Genera numeri di inventario per libri che ne sono privi
  try {
    const booksWithout = db.prepare("SELECT id FROM books WHERE inventory_number IS NULL OR inventory_number = ''").all();
    for (const { id } of booksWithout) {
      let num, exists;
      do {
        num = 'CP' + String(Math.floor(100000 + Math.random() * 900000));
        exists = db.prepare('SELECT id FROM books WHERE inventory_number = ?').get(num);
      } while (exists);
      db.prepare('UPDATE books SET inventory_number = ? WHERE id = ?').run(num, id);
    }
  } catch {}
}

module.exports = { getDb, DB_PATH };
