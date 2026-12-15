'use strict';
/**
 * OPAC SBN — Servizio Bibliotecario Nazionale (ICCU)
 * https://opac.sbn.it
 *
 * API interna (Liferay + Solr):
 *   POST /o/opac-api/titles-search-post
 *   Parametri (form-urlencoded): core=sbn, page=1, titolo_all=..., nome=..., monocampo=...
 *
 * I risultati non contengono ISBN (solo BID interni), ma forniscono
 * titolo, autore, editore e anno — utilissimi per libri italiani.
 */

const axios = require('axios');

const BASE        = 'https://opac.sbn.it';
const SEARCH_PATH = '/o/opac-api/titles-search-post';

const HEADERS = {
  'User-Agent':    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  'Accept':        'application/json, */*',
  'Referer':       'https://opac.sbn.it/ricerca-avanzata',
  'Content-Type':  'application/x-www-form-urlencoded',
};

/* ── Core HTTP ──────────────────────────────────────────────────── */

async function sbnPost(params, page = 1) {
  const body = new URLSearchParams({ core: 'sbn', page: String(page), ...params }).toString();
  const res  = await axios.post(BASE + SEARCH_PATH, body, {
    headers:        HEADERS,
    timeout:        18000,
    validateStatus: s => s < 500,
  });
  if (res.status >= 400) throw new Error(`SBN HTTP ${res.status}`);
  return res.data?.data || null;
}

/* ── Parsing ────────────────────────────────────────────────────── */

/**
 * Inverte "Cognome, Nome" → "Nome Cognome"
 * (formato AACR2/MARC usato dal catalogo SBN)
 */
function invertName(s) {
  if (!s) return '';
  const parts = s.split(',');
  if (parts.length < 2) return s.trim();
  return [parts.slice(1).join(',').trim(), parts[0].trim()].filter(Boolean).join(' ');
}

/**
 * Parsa "Città : Editore, Anno" → { publisher, year }
 * Gestisce varianti come "stampa 1985", "©2018", etc.
 */
function parsePubInfo(raw) {
  if (!raw) return { publisher: null, year: null };
  // Rimuove la città (prima parte separata da " : ")
  const parts = raw.split(/\s*:\s*/);
  const pubYearStr = parts.length >= 2 ? parts.slice(1).join(':').trim() : raw;

  // Anno: primo gruppo di 4 cifre dal 1400 al 2099
  const yearMatch = pubYearStr.match(/\b(1[4-9]\d{2}|20\d{2})\b/);
  const year      = yearMatch ? parseInt(yearMatch[1]) : null;

  // Editore: rimuove anno e indicatori tipo "stampa", "©", "c", "cop."
  let publisher = pubYearStr
    .replace(/[,;]\s*(stampa\s+)?(©|c\.|cop\.)?\s*\d{4}.*$/i, '')
    .replace(/^(stampa\s+)?(©|c\.|cop\.)?\s*\d{4}/i, '')
    .trim()
    .replace(/[,;]+$/, '')
    .trim() || null;

  return { publisher, year };
}

function mapResult(item) {
  if (!item) return null;

  // "title" è un oggetto { text: "Cognome, Nome", info: "Titolo / Autore" }
  // oppure (rare volte) una stringa semplice
  const titleObj   = item.title;
  const titleText  = typeof titleObj === 'string' ? titleObj : (titleObj?.text  || '');
  const titleInfo  = typeof titleObj === 'string' ? titleObj : (titleObj?.info  || '');

  // Autore: da title.text (MARC "Cognome, Nome") oppure da pretitle (se presente)
  // oppure estratto da title.info come secondo segmento dopo " / "
  let authorRaw = (item.pretitle || titleText || '').trim();
  if (!authorRaw && titleInfo.includes('/')) {
    authorRaw = (titleInfo.split(/\s*\/\s*/)[1] || '').trim();
  }
  const authorName = invertName(authorRaw);

  // Titolo: primo segmento di title.info (prima del " / ")
  const titleFull  = titleInfo || titleText;
  const titleClean = titleFull.split(/\s*\/\s*/)[0].trim();
  if (!titleClean || titleClean.length < 2) return null;

  // Editore + anno: da infos[0] = "Città : Editore, Anno" o "Editore, Anno"
  const info0 = (Array.isArray(item.infos) ? item.infos[0] : '') || '';
  const { publisher, year } = parsePubInfo(info0);

  return {
    source:    'sbn',
    title:     titleClean,
    subtitle:  null,
    authors:   authorName ? [{ name: authorName, role: 'author' }] : [],
    publisher,
    year,
    isbn13:    null,   // non presente nei risultati di lista SBN
    isbn10:    null,
    language:  'ita',
    cover_url: null,
    synopsis:  null,
  };
}

/* ── Deduplication interna ──────────────────────────────────────── */

function dedupResults(items) {
  const seen = new Set();
  return items.filter(r => {
    const key = (r.title + '|' + (r.authors[0]?.name || '') + '|' + (r.year || '')).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* ── API pubblica ─────────────────────────────────────────────── */

/**
 * Ricerca testuale libera (monocampo — cerca titolo, autore, editore).
 */
async function searchBooks(query) {
  try {
    const safe  = (query || '').trim();
    if (!safe) return [];
    const data  = await sbnPost({ monocampo: safe });
    const items = (data?.results || []).map(mapResult).filter(Boolean);
    return dedupResults(items).slice(0, 15);
  } catch (e) {
    console.warn('[SBN] searchBooks error:', e.message);
    return [];
  }
}

/**
 * Ricerca per titolo + autore (più precisa del monocampo).
 */
async function searchByTitleAuthor(title, author) {
  try {
    const safeTitle  = (title  || '').trim();
    const safeAuthor = (author || '').trim();
    if (!safeTitle && !safeAuthor) return [];

    const params = {};
    if (safeTitle)  params.titolo_all = safeTitle;
    if (safeAuthor) params.nome       = safeAuthor;

    const data  = await sbnPost(params);
    const items = (data?.results || []).map(mapResult).filter(Boolean);
    if (items.length > 0) return dedupResults(items).slice(0, 15);

    // Fallback: ricerca titolo-only se la combinata non dà risultati
    if (safeTitle && safeAuthor) {
      const data2  = await sbnPost({ titolo_all: safeTitle });
      const items2 = (data2?.results || []).map(mapResult).filter(Boolean);
      return dedupResults(items2).slice(0, 15);
    }
    return [];
  } catch (e) {
    console.warn('[SBN] searchByTitleAuthor error:', e.message);
    return [];
  }
}

/**
 * Lookup per ISBN — usa monocampo con l'ISBN come parola chiave.
 * SBN non ha un endpoint ISBN dedicato accessibile pubblicamente,
 * ma l'ISBN compare nei record e viene trovato dalla ricerca libera.
 */
async function getByISBN(isbn) {
  try {
    const clean = (isbn || '').replace(/[-\s]/g, '');
    if (!clean) return null;
    const data  = await sbnPost({ monocampo: clean });
    const items = (data?.results || []).map(mapResult).filter(Boolean);
    return items[0] || null;
  } catch (e) {
    console.warn('[SBN] getByISBN error:', e.message);
    return null;
  }
}

/* ── Scheda completa: soggetti, Dewey, collana, titolo dell'opera ─────
   La ricerca dà solo i dati essenziali. La scheda vera si legge in due passi:
   1. opacmobilegw/search.json trova il BID (per ISBN o per titolo e autore);
   2. opac-api/title restituisce la scheda a tabella, la stessa che si vede
      sul sito, con Soggetti, Classificazione Dewey, Collezione e Titolo di
      opera (il titolo uniforme, che lega le edizioni della stessa opera). */

const MOBILE = 'https://opac.sbn.it/opacmobilegw';
const HEADERS_JSON = { 'User-Agent': HEADERS['User-Agent'], 'Accept': 'application/json', 'Referer': 'https://opac.sbn.it/' };

async function cercaBid({ isbn, title, author }) {
  const params = isbn ? { isbn: String(isbn).replace(/[-\s]/g, '') }
                      : { any: [title, author].filter(Boolean).join(' '), type: 0, rows: 10 };
  if (!params.isbn && !params.any) return null;
  const r = await axios.get(`${MOBILE}/search.json`, { params, headers: HEADERS_JSON, timeout: 18000 });
  const recs = (r.data?.briefRecords || []).filter(x => x.livello === 'Monografia');
  if (!recs.length) return null;
  if (isbn) return recs[0];
  // per titolo: si sceglie la monografia il cui titolo comincia come quello cercato
  const { chiaveTitolo, chiaveNome } = require('./testo');
  const kt = chiaveTitolo(title);
  const ka = chiaveNome(author);
  return recs.find(x => chiaveTitolo((x.titolo || '').split(' / ')[0]) === kt
                      && (!ka || chiaveNome(x.autorePrincipale) === ka)) || null;
}

function testoCella(c) {
  if (!c) return '';
  if (c.value) return String(c.value).trim();
  if (c.label) return String(c.label).trim();
  if (Array.isArray(c.values)) return c.values.map(v => [v.value, v.label].filter(Boolean).join(' ')).join(' ; ');
  if (Array.isArray(c.contents)) return c.contents.map(testoCella).filter(Boolean).join(' ');
  return '';
}

const LINGUE = {
  italiano: 'it', inglese: 'en', francese: 'fr', tedesco: 'de', spagnolo: 'es',
  portoghese: 'pt', latino: 'la', greco: 'el', 'greco antico': 'grc', 'greco moderno': 'el',
  russo: 'ru', olandese: 'nl', ebraico: 'he', arabo: 'ar', cinese: 'zh', giapponese: 'ja',
  polacco: 'pl', ceco: 'cs', ungherese: 'hu', svedese: 'sv', danese: 'da', norvegese: 'no',
  catalano: 'ca', romeno: 'ro', turco: 'tr', sanscrito: 'sa', persiano: 'fa',
};
function codiceLingua(nome) {
  const n = String(nome || '').toLowerCase().split(/[,;]/)[0].trim();
  return LINGUE[n] || n || null;
}

function parseScheda(risultato) {
  const righe = {};
  for (const blocco of risultato.contents || []) {
    for (const riga of blocco.body || []) {
      const titolo = riga[0]?.value;
      if (titolo) righe[titolo.trim()] = riga[1];
    }
  }
  const out = { sbn_bid: risultato.id || null };

  const sog = righe['Soggetti'];
  if (sog?.values) out.subjects = sog.values.map(v => String(v.value || '').trim()).filter(Boolean);

  const dew = righe['Classificazione Dewey'];
  if (dew?.values?.[0]) {
    out.dewey = String(dew.values[0].value || '').trim() || null;
    // "(23.) EBRAISMO. TRADIZIONI, RITI" → "Ebraismo. Tradizioni, riti"
    const et = String(dew.values[0].label || '').replace(/^\(\d+\.?\)\s*/, '').trim();
    out.dewey_label = et
      ? (et.charAt(0) + et.slice(1).toLowerCase()).replace(/([.;]\s+)([a-zà-ù])/g, (m, a, b) => a + b.toUpperCase())
      : null;
  }

  const coll = righe['Collezione'];
  if (coll?.values?.[0]) {
    out.collana = String(coll.values[0].value || '').trim() || null;
    const n = String(coll.values[0].label || '').replace(/^;\s*/, '').trim();
    if (n) out.collana_numero = n;
  }

  // Titolo di opera: il primo link porta il titolo uniforme
  const op = righe['Titolo di opera'];
  const primoLink = (function scava(c) {
    if (!c) return null;
    if (Array.isArray(c.values) && c.values[0]?.value) return c.values[0].value;
    for (const x of c.contents || []) { const r = scava(x); if (r) return r; }
    return null;
  })(op);
  if (primoLink) out.uniform_title = String(primoLink).trim();

  const fis = testoCella(righe['Descrizione fisica']);
  if (fis) {
    const cm = fis.match(/(\d+(?:[.,]\d+)?)\s*cm/);
    if (cm) out.height_cm = parseFloat(cm[1].replace(',', '.'));
    // pagine: il numero più grande prima di "p."
    const p = [...fis.matchAll(/(\d+)\s*p\./g)].map(m => +m[1]);
    if (p.length) out.pages = Math.max(...p);
  }

  const ed = testoCella(righe['Edizione']);
  if (ed) out.edition_statement = ed;
  const linguaOrig = testoCella(righe["Lingua dell'opera originale"]);
  if (linguaOrig) out.original_language = codiceLingua(linguaOrig);
  const lingua = testoCella(righe['Lingua di pubblicazione']);
  if (lingua) out.language = codiceLingua(lingua);
  const pub = testoCella(righe['Pubblicazione']);
  if (pub) {
    const { publisher, year } = parsePubInfo(pub);
    out.publisher = publisher;
    out.year = year;
    const luogo = pub.split(/\s*:\s*/)[0];
    if (luogo && luogo !== pub) out.publisher_place = luogo.trim();
  }
  const numeri = righe['Numeri'];
  if (numeri?.contents) {
    for (const n of numeri.contents) {
      if (String(n.key || '').includes('ISBN')) {
        const v = String(n.value || '').replace(/[^0-9X]/gi, '');
        if (v.length === 13) out.isbn13 = v;
        else if (v.length === 10) out.isbn10 = v;
      }
    }
  }
  return out;
}

/* Scheda completa per ISBN o per titolo e autore. null se non trovata. */
async function getDettaglio({ isbn, title, author, bid } = {}) {
  let id = bid || null;
  if (!id) {
    const breve = await cercaBid({ isbn, title, author });
    if (!breve) return null;
    id = String(breve.codiceIdentificativo || '').replace(/\\/g, '');
  }
  if (!id) return null;
  const r = await axios.get(`${BASE}/o/opac-api/title`, {
    params: { id, core: 'sbn' }, headers: HEADERS_JSON, timeout: 20000,
  });
  const ris = r.data?.data?.results?.[0];
  if (!ris) return null;
  return parseScheda(ris);
}

module.exports = { searchBooks, searchByTitleAuthor, getByISBN, getDettaglio };
