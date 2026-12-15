/* ══════════════════════════════════════════════════════════════════════════
   Importazione.

   Un solo percorso per tutti i formati: il modello di Malachia
   (template_importazione.csv), l'esportazione di Goodreads, quella di
   LibraryThing (TSV o CSV) e un CSV qualsiasi con intestazioni riconoscibili.
   Il formato si riconosce dalle intestazioni.

   1. Anteprima: ogni riga viene letta, ripulita (ISBN controllati e portati
      a 13 cifre, anni e pagine come numeri) e confrontata col catalogo e con
      le altre righe del file per trovare i doppioni.
   2. Conferma: per ogni doppione si sceglie se saltarlo, aggiornare il
      record esistente (solo nei campi vuoti: copertine caricate a mano, note
      e dati già scritti non si toccano) o crearne comunque uno nuovo.
      Ogni riga è una transazione a sé: una riga sbagliata non ferma le altre.
   3. Storico: ogni importazione resta registrata con l'esito riga per riga,
      scaricabile in CSV.
   ══════════════════════════════════════════════════════════════════════════ */
const crypto = require('crypto');
const { parse } = require('csv-parse/sync');
const { normalizzaIsbn, chiaveIsbn } = require('./services/isbn');
const { chiaveTitolo, chiaveNome } = require('./services/testo');

/* ── Intestazioni riconosciute ──────────────────────────────────────── */
// campo interno → nomi di colonna possibili (confrontati senza maiuscole e spazi)
const ALIAS = {
  title:             ['title', 'titolo'],
  subtitle:          ['subtitle', 'sottotitolo'],
  original_title:    ['originaltitle', 'titolooriginale'],
  author:            ['author', 'autore', 'autori', 'authors', 'primaryauthor', 'authorlf'],
  additional_authors:['additionalauthors', 'secondaryauthor', 'altriautori', 'coautori'],
  editor:            ['editor', 'curatore', 'curatori'],
  translator:        ['translator', 'traduttore', 'traduttori'],
  publisher:         ['publisher', 'editore', 'publication'],
  publisher_place:   ['luogoedizione', 'luogo', 'placeofpublication'],
  year:              ['year', 'anno', 'yearpublished', 'date', 'datapubblicazione', 'originalpublicationyear'],
  edition:           ['edition', 'edizione'],
  isbn13:            ['isbn13'],
  isbn10:            ['isbn10'],
  isbn_any:          ['isbn', 'ean', 'codice'],
  isbns:             ['isbns'],
  language:          ['language', 'lingua', 'languages'],
  original_language: ['originallanguage', 'originallanguages', 'linguaoriginale'],
  pages:             ['pages', 'pagine', 'numberofpages', 'pagecount'],
  genre:             ['genre', 'genere'],
  series_name:       ['series', 'serie'],
  series_volume:     ['volumeserie', 'seriesvolume', 'seriesnumber'],
  collana:           ['collana', 'collection'],
  status:            ['status', 'stato', 'exclusiveshelf'],
  current_page:      ['paginacorrente', 'currentpage'],
  format:            ['format', 'formato', 'binding', 'media'],
  condition:         ['condition', 'condizione'],
  acquisition:       ['acquisition', 'acquisizione'],
  price:             ['price', 'prezzo', 'purchaseprice'],
  signed:            ['signed', 'autografato'],
  location_room:     ['stanza', 'room'],
  location_bookcase: ['libreria', 'bookcase'],
  location_shelf:    ['ripiano', 'shelf'],
  location_position: ['posizione', 'position'],
  tags:              ['tags', 'tag', 'bookshelves', 'collections'],
  subjects:          ['subjects', 'soggetti'],
  dewey:             ['dewey', 'deweydecimal', 'ddc', 'classificazionedewey'],
  dewey_label:       ['deweywording'],
  discovered_via:    ['scopertotramite', 'discoveredvia', 'fromwhere'],
  personal_notes:    ['notepersonali', 'note', 'myreview', 'review', 'privatecomment', 'comment', 'comments', 'privatecomments'],
  synopsis:          ['summary', 'sinossi', 'trama', 'synopsis', 'description'],
  rating:            ['rating', 'valutazione', 'myrating'],
  date_read:         ['dateread', 'datalettura'],
  date_started:      ['datestarted'],
  date_added:        ['dateadded', 'entrydate', 'acquired'],
  copies:            ['copies', 'copie'],
  goodreads_id:      ['bookid'],
  height_cm:         ['height', 'altezza'],
};

const pulisciChiave = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function riconosciFormato(intestazioni) {
  const h = new Set(intestazioni.map(pulisciChiave));
  if (h.has('exclusiveshelf') || h.has('bookshelves')) return 'goodreads';
  if (h.has('primaryauthor') || h.has('deweywording') || h.has('lcclassification')) return 'librarything';
  if (h.has('titolo') && h.has('autore')) return 'malachia';
  return 'csv';
}

function mappaColonne(intestazioni, formato) {
  const mappa = {};
  const norm = intestazioni.map(pulisciChiave);
  // per ogni campo vince il primo alias dell'elenco presente nel file
  for (const [campo, nomi] of Object.entries(ALIAS)) {
    for (const nome of nomi) {
      const i = norm.indexOf(nome);
      if (i >= 0) { mappa[campo] = intestazioni[i]; break; }
    }
  }
  // In Goodreads "Book Id" è l'id Goodreads; in LibraryThing è il suo id interno
  if (formato !== 'goodreads') delete mappa.goodreads_id;
  // LibraryThing: "ISBN" contiene "[8845921483]"; "ISBNs" l'elenco
  return mappa;
}

/* ── Pulizia dei valori ─────────────────────────────────────────────── */
const numero = v => { const n = parseFloat(String(v ?? '').replace(',', '.').replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : null; };
const intero = v => { const n = numero(v); return n === null ? null : Math.round(n); };
const anno = v => { const m = String(v ?? '').match(/\b(1[0-9]{3}|20[0-9]{2})\b/); return m ? +m[1] : null; };
const lista = v => String(v ?? '').split(/[,;|]/).map(s => s.trim()).filter(Boolean);
const testo = v => { const s = String(v ?? '').replace(/^="?|"$/g, '').trim(); return s || null; };

const STATI = {
  read: 'read', letto: 'read', 'currently-reading': 'reading', reading: 'reading', 'in lettura': 'reading',
  'to-read': 'tbr', tbr: 'tbr', 'da leggere': 'tbr', abandoned: 'abandoned', abbandonato: 'abandoned',
};
const FORMATI = {
  hardcover: 'hardcover', cartonato: 'hardcover', rilegato: 'hardcover',
  paperback: 'paperback', brossura: 'paperback', 'mass market paperback': 'paperback', 'trade paperback': 'paperback',
  ebook: 'ebook', 'kindle edition': 'ebook', 'ebook (epub)': 'ebook',
  audiobook: 'audiobook', audiolibro: 'audiobook', 'audio cd': 'audiobook',
  comics: 'comics', fumetto: 'comics',
};
const LINGUE = { italiano: 'it', italian: 'it', inglese: 'en', english: 'en', francese: 'fr', french: 'fr',
  tedesco: 'de', german: 'de', spagnolo: 'es', spanish: 'es', latino: 'la', latin: 'la', greco: 'el', greek: 'el' };
const lingua = v => { const s = (testo(v) || '').toLowerCase().split(/[,;]/)[0].trim(); return s ? (LINGUE[s] || s) : null; };

// scaffali e raccolte predefiniti di Goodreads e LibraryThing: non sono tag tuoi
const ETICHETTE_DI_SISTEMA = new Set(['read', 'to-read', 'currently-reading', 'your library', 'wishlist',
  'to read', 'read but unowned', 'currently reading', 'favorites']);

/* LibraryThing scrive la pubblicazione tutta in una colonna:
   "Milano : Bompiani (1982), Edition: 2" → editore "Bompiani", luogo "Milano". */
function editore(v, formato) {
  const s = testo(v);
  if (!s || formato !== 'librarything') return s;
  const senzaAnno = s.split(/\s*[(,]/)[0];
  return (senzaAnno.includes(':') ? senzaAnno.split(':').slice(1).join(':') : senzaAnno).trim() || null;
}
function luogo(v, formato) {
  const s = testo(v);
  if (!s || formato !== 'librarything' || !s.includes(':')) return null;
  return s.split(':')[0].trim() || null;
}

/* Elenco di nomi. Con ";" o "|" i nomi sono separati da quelli; altrimenti
   in LibraryThing la virgola separa cognome e nome ("Eco, Umberto"), negli
   altri formati separa un autore dall'altro ("Umberto Eco, Italo Calvino"). */
function autori(campo, ruolo, formato) {
  const s = String(campo ?? '').trim();
  if (!s) return [];
  let nomi;
  if (/[;|]/.test(s)) nomi = s.split(/[;|]/);
  else if (formato === 'librarything') nomi = [s];
  else nomi = s.split(',');
  return nomi.map(n => n.trim()).filter(Boolean).map(nome => {
    const parti = nome.split(',');
    const n = parti.length === 2 ? `${parti[1].trim()} ${parti[0].trim()}` : nome;
    return { name: n.replace(/\s+/g, ' ').trim(), role: ruolo };
  }).filter(a => a.name);
}

function rigaInLibro(r, mappa, formato) {
  const v = campo => mappa[campo] !== undefined ? r[mappa[campo]] : undefined;
  const problemi = [];

  // ISBN: prima i campi dedicati, poi l'elenco di LibraryThing
  let isbn = null;
  for (const cand of [v('isbn13'), v('isbn10'), v('isbn_any'), ...lista(v('isbns'))]) {
    const pulito = String(cand ?? '').replace(/[[\]="]/g, '');
    if (!pulito.trim()) continue;
    isbn = normalizzaIsbn(pulito);
    if (isbn) break;
    problemi.push(`ISBN non valido: ${pulito.trim()}`);
  }

  const libro = {
    title: testo(v('title')),
    subtitle: testo(v('subtitle')),
    original_title: testo(v('original_title')),
    authors: [
      ...autori(v('author'), 'author', formato),
      ...autori(v('additional_authors'), 'author', formato),
      ...autori(v('editor'), 'editor', formato),
      ...autori(v('translator'), 'translator', formato),
    ],
    publisher: editore(v('publisher'), formato),
    publisher_place: testo(v('publisher_place')) || luogo(v('publisher'), formato),
    year: anno(v('year')),
    edition: intero(v('edition')),
    isbn13: isbn?.isbn13 || null,
    isbn10: isbn?.isbn10 || null,
    language: lingua(v('language')),
    original_language: lingua(v('original_language')),
    pages: intero(v('pages')),
    genre: testo(v('genre')),
    series_name: testo(v('series_name')),
    series_volume: numero(v('series_volume')),
    collana: testo(v('collana')),
    status: STATI[(testo(v('status')) || '').toLowerCase()] || null,
    current_page: intero(v('current_page')),
    format: FORMATI[(testo(v('format')) || '').toLowerCase()] || null,
    condition: testo(v('condition')),
    acquisition: testo(v('acquisition')),
    price: numero(v('price')),
    signed: ['1', 'si', 'sì', 'true', 'yes'].includes(String(v('signed') ?? '').toLowerCase()) ? 1 : 0,
    location_room: testo(v('location_room')),
    location_bookcase: testo(v('location_bookcase')),
    location_shelf: intero(v('location_shelf')),
    location_position: intero(v('location_position')),
    tags: lista(v('tags')).filter(t => !ETICHETTE_DI_SISTEMA.has(t.toLowerCase())),
    subjects: lista(v('subjects')),
    dewey: (testo(v('dewey')) || '').match(/\d{3}(\.\d+)?/)?.[0] || null,
    dewey_label: testo(v('dewey_label')),
    discovered_via: testo(v('discovered_via')),
    personal_notes: testo(v('personal_notes')),
    synopsis: testo(v('synopsis')),
    rating: intero(v('rating')) || null,
    date_read: testo(v('date_read')),
    date_started: testo(v('date_started')),
    date_added: testo(v('date_added')),
    copies: intero(v('copies')) || null,
    goodreads_id: testo(v('goodreads_id')),
    height_cm: numero(v('height_cm')),
  };
  if (libro.rating && libro.rating > 5) libro.rating = Math.round(libro.rating / 2);
  if (!libro.title) problemi.push('Titolo mancante');
  return { libro, problemi };
}

/* ── Doppioni ───────────────────────────────────────────────────────── */
function indiceCatalogo(db) {
  const perIsbn = new Map(), perTitolo = new Map();
  const righe = db.prepare(`SELECT b.id, b.title, b.isbn13, b.isbn10,
      (SELECT a.name FROM authors a JOIN book_authors ba ON a.id = ba.author_id
        WHERE ba.book_id = b.id ORDER BY ba.display_order LIMIT 1) AS autore
      FROM books b WHERE b.status <> 'wishlist'`).all();
  for (const r of righe) {
    for (const i of [r.isbn13, r.isbn10]) { const k = chiaveIsbn(i); if (k && !perIsbn.has(k)) perIsbn.set(k, r); }
    const kt = chiaveTitolo(r.title) + '|' + chiaveNome(r.autore);
    if (chiaveTitolo(r.title) && !perTitolo.has(kt)) perTitolo.set(kt, r);
  }
  return { perIsbn, perTitolo };
}

function trovaDoppione(indice, libro) {
  if (libro.isbn13) {
    const r = indice.perIsbn.get(libro.isbn13);
    if (r) return { id: r.id, title: r.title, motivo: 'stesso ISBN' };
    // con ISBN diverso è un'altra edizione: non è un doppione
    return null;
  }
  const k = chiaveTitolo(libro.title) + '|' + chiaveNome(libro.authors[0]?.name);
  const r = indice.perTitolo.get(k);
  return r ? { id: r.id, title: r.title, motivo: 'stesso titolo e autore' } : null;
}

/* ── Anteprime in memoria (un'ora) ──────────────────────────────────── */
const anteprime = new Map();
function ricorda(dati) {
  const token = crypto.randomUUID();
  anteprime.set(token, { ...dati, scade: Date.now() + 3600_000 });
  for (const [t, a] of anteprime) if (a.scade < Date.now()) anteprime.delete(t);
  return token;
}

function anteprima(db, { contenuto, nomeFile, formato: forzato }) {
  const testoFile = contenuto.replace(/^﻿/, '');
  const primaRiga = testoFile.split(/\r?\n/)[0] || '';
  const separatore = primaRiga.includes('\t') ? '\t'
    : (primaRiga.split(';').length > primaRiga.split(',').length ? ';' : ',');
  const record = parse(testoFile, {
    columns: true, skip_empty_lines: true, trim: true, relax_quotes: true,
    relax_column_count: true, delimiter: separatore, bom: true,
  });
  if (!record.length) return { errore: 'Il file non contiene righe' };
  const intestazioni = Object.keys(record[0]);
  const formato = forzato && forzato !== 'auto' ? forzato : riconosciFormato(intestazioni);
  const mappa = mappaColonne(intestazioni, formato);
  if (!mappa.title) return { errore: 'Non trovo la colonna del titolo: controlla le intestazioni del file' };

  const indice = indiceCatalogo(db);
  const nelFile = new Map();
  const righe = record.map((r, i) => {
    const { libro, problemi } = rigaInLibro(r, mappa, formato);
    let doppione = libro.title ? trovaDoppione(indice, libro) : null;
    // doppioni dentro lo stesso file
    const kf = libro.isbn13 || (chiaveTitolo(libro.title) + '|' + chiaveNome(libro.authors[0]?.name));
    if (!doppione && libro.title && nelFile.has(kf)) {
      doppione = { riga: nelFile.get(kf), motivo: 'ripetuto nel file' };
    } else if (libro.title) nelFile.set(kf, i + 1);
    return { riga: i + 1, libro, problemi, doppione };
  });
  const token = ricorda({ righe, formato, nomeFile });
  const colonneIgnorate = intestazioni.filter(h => !Object.values(mappa).includes(h));
  return {
    token, formato, nomeFile, totale: righe.length,
    doppioni: righe.filter(r => r.doppione).length,
    con_problemi: righe.filter(r => r.problemi.length).length,
    colonne: mappa, colonne_ignorate: colonneIgnorate,
    righe: righe.map(r => ({
      riga: r.riga, problemi: r.problemi, doppione: r.doppione,
      title: r.libro.title, autori: r.libro.authors.map(a => a.name).join(', '),
      year: r.libro.year, publisher: r.libro.publisher, isbn13: r.libro.isbn13,
    })),
  };
}

/* ── Scrittura ──────────────────────────────────────────────────────── */
function trovaOCreaAutore(db, nome) {
  const esiste = db.prepare('SELECT id FROM authors WHERE name = ? COLLATE NOCASE').get(nome);
  if (esiste) return esiste.id;
  const id = crypto.randomUUID();
  const parti = nome.trim().split(/\s+/);
  const sort = parti.length > 1 ? `${parti.slice(-1)[0]}, ${parti.slice(0, -1).join(' ')}`.toLowerCase() : nome.toLowerCase();
  db.prepare('INSERT INTO authors (id, name, name_sort) VALUES (?,?,?)').run(id, nome, sort);
  return id;
}

const CAMPI_SEMPLICI = ['title', 'subtitle', 'original_title', 'publisher', 'publisher_place', 'year', 'edition',
  'isbn13', 'isbn10', 'language', 'original_language', 'pages', 'series_name', 'series_volume', 'collana',
  'current_page', 'format', 'condition', 'acquisition', 'price', 'location_room', 'location_bookcase',
  'location_shelf', 'location_position', 'dewey', 'dewey_label', 'discovered_via', 'personal_notes',
  'synopsis', 'goodreads_id', 'height_cm'];

const CONDIZIONI = new Set(['new', 'good', 'fair', 'poor']);
const ACQUISIZIONI = new Set(['purchased', 'gift', 'loan', 'digital']);

function genereId(db, nome) {
  if (!nome) return null;
  return db.prepare('SELECT id FROM genres WHERE name = ? COLLATE NOCASE').get(nome)?.id || null;
}

function creaLibro(db, libro, importId) {
  const { completaNuovo } = require('./routes/books');
  const id = crypto.randomUUID();
  const dati = { ...libro };
  if (!CONDIZIONI.has(dati.condition)) dati.condition = null;
  if (!ACQUISIZIONI.has(dati.acquisition)) dati.acquisition = null;
  const cols = ['id', ...CAMPI_SEMPLICI, 'status', 'tags', 'subjects', 'signed', 'genre_id', 'import_id',
    'copies_owned', 'added_at'];
  const val = [id, ...CAMPI_SEMPLICI.map(k => dati[k] ?? null), dati.status || 'tbr',
    JSON.stringify(dati.tags || []), JSON.stringify(dati.subjects || []), dati.signed || 0,
    genereId(db, dati.genre), importId, dati.copies || 1,
    dati.date_added && !isNaN(Date.parse(dati.date_added)) ? new Date(dati.date_added).toISOString() : new Date().toISOString()];
  db.prepare(`INSERT INTO books (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...val);
  if (!dati.format) db.prepare("UPDATE books SET format = 'paperback' WHERE id = ?").run(id);
  if (!db.prepare('SELECT inventory_number FROM books WHERE id = ?').get(id).inventory_number) {
    db.prepare('UPDATE books SET inventory_number = ? WHERE id = ?').run(require('./db/inventario').nuovoInventario(db), id);
  }
  aggiungiAutori(db, id, libro.authors, 0);
  aggiungiLettura(db, id, libro);
  completaNuovo(db, id, {});
  return id;
}

function aggiungiAutori(db, bookId, lista, da) {
  let i = da;
  for (const a of lista || []) {
    const aid = trovaOCreaAutore(db, a.name);
    db.prepare('INSERT OR IGNORE INTO book_authors (book_id, author_id, role, display_order) VALUES (?,?,?,?)')
      .run(bookId, aid, a.role || 'author', i++);
  }
}

function aggiungiLettura(db, bookId, libro) {
  if (!libro.date_read && !libro.rating) return;
  if (libro.status && libro.status !== 'read' && !libro.date_read) return;
  const n = db.prepare('SELECT COUNT(*) AS n FROM reading_history WHERE book_id = ?').get(bookId).n;
  if (n && !libro.date_read) return;
  if (libro.date_read && db.prepare('SELECT 1 FROM reading_history WHERE book_id = ? AND date_end = ?').get(bookId, libro.date_read)) return;
  db.prepare(`INSERT INTO reading_history (id, book_id, date_start, date_end, rating, reread_number)
              VALUES (?,?,?,?,?,?)`).run(crypto.randomUUID(), bookId, libro.date_started || null,
    libro.date_read || null, libro.rating && libro.rating <= 5 ? libro.rating : null, n + 1);
}

/* Aggiorna un record esistente solo nei campi vuoti. */
function aggiornaLibro(db, bookId, libro) {
  const attuale = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  if (!attuale) throw new Error('Il record da aggiornare non esiste più');
  const set = [], val = [], cambiati = [];
  for (const k of CAMPI_SEMPLICI) {
    const nuovo = libro[k];
    if (nuovo === null || nuovo === undefined || nuovo === '') continue;
    const vecchio = attuale[k];
    if (vecchio !== null && vecchio !== undefined && vecchio !== '' && vecchio !== 0) continue;
    if (k === 'condition' && !CONDIZIONI.has(nuovo)) continue;
    if (k === 'acquisition' && !ACQUISIZIONI.has(nuovo)) continue;
    set.push(`${k} = ?`); val.push(nuovo); cambiati.push(k);
  }
  // tag e soggetti: si uniscono a quelli esistenti
  for (const k of ['tags', 'subjects']) {
    let vecchi = [];
    try { vecchi = JSON.parse(attuale[k] || '[]'); } catch {}
    const uniti = [...new Set([...vecchi, ...(libro[k] || [])])];
    if (uniti.length > vecchi.length) { set.push(`${k} = ?`); val.push(JSON.stringify(uniti)); cambiati.push(k); }
  }
  if (!attuale.genre_id && libro.genre) {
    const g = genereId(db, libro.genre);
    if (g) { set.push('genre_id = ?'); val.push(g); cambiati.push('genre_id'); }
  }
  if (set.length) {
    set.push("updated_at = datetime('now')");
    db.prepare(`UPDATE books SET ${set.join(', ')} WHERE id = ?`).run(...val, bookId);
  }
  // autori: si aggiungono solo se il record non ne ha
  if (!db.prepare('SELECT 1 FROM book_authors WHERE book_id = ?').get(bookId) && libro.authors?.length) {
    aggiungiAutori(db, bookId, libro.authors, 0); cambiati.push('autori');
  }
  aggiungiLettura(db, bookId, libro);
  return cambiati;
}

function conferma(db, { token, strategia = 'salta', decisioni = {} }) {
  const a = anteprime.get(token);
  if (!a) return { errore: "L'anteprima è scaduta: ricarica il file" };
  const importId = crypto.randomUUID();
  const report = [];
  const creatiPerRiga = new Map();
  let creati = 0, aggiornati = 0, saltati = 0, falliti = 0;

  for (const r of a.righe) {
    const azione = decisioni[r.riga] || (r.doppione ? strategia : 'crea');
    const voce = { riga: r.riga, titolo: r.libro.title, autori: r.libro.authors.map(x => x.name).join(', '), isbn: r.libro.isbn13 };
    try {
      if (!r.libro.title) throw new Error('Titolo mancante');
      if (azione === 'salta') { saltati++; report.push({ ...voce, esito: 'saltato', messaggio: r.doppione?.motivo || '' }); continue; }
      if (azione === 'aggiorna' && r.doppione) {
        const bersaglio = r.doppione.id || creatiPerRiga.get(r.doppione.riga);
        if (!bersaglio) throw new Error('Record da aggiornare non trovato');
        const cambiati = db.transaction(() => aggiornaLibro(db, bersaglio, r.libro))();
        aggiornati++;
        report.push({ ...voce, esito: 'aggiornato', book_id: bersaglio,
          messaggio: cambiati.length ? 'campi riempiti: ' + cambiati.join(', ') : 'niente da aggiungere' });
        continue;
      }
      const id = db.transaction(() => creaLibro(db, r.libro, importId))();
      creatiPerRiga.set(r.riga, id);
      creati++;
      report.push({ ...voce, esito: 'creato', book_id: id, messaggio: r.problemi.join('; ') });
    } catch (e) {
      falliti++;
      report.push({ ...voce, esito: 'errore', messaggio: e.message });
    }
  }
  db.prepare(`INSERT INTO imports (id, source, filename, total, created, updated, skipped, failed, report)
              VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(importId, a.formato, a.nomeFile || null, a.righe.length, creati, aggiornati, saltati, falliti, JSON.stringify(report));
  anteprime.delete(token);
  return { id: importId, totale: a.righe.length, creati, aggiornati, saltati, falliti };
}

function reportCsv(imp) {
  let righe = [];
  try { righe = JSON.parse(imp.report || '[]'); } catch {}
  const esc = v => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const intest = ['riga', 'esito', 'titolo', 'autori', 'isbn', 'messaggio'];
  return '﻿' + [intest.join(','), ...righe.map(r => intest.map(k => esc(r[k])).join(','))].join('\n');
}

module.exports = { anteprima, conferma, reportCsv, riconosciFormato };
