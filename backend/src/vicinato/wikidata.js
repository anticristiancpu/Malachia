/* Autori su Wikidata: movimento (P135), ambito di lavoro (P101), influenzato
   da (P737), allievo di (P1066). Servono al vicinato: due autori dello
   stesso movimento o legati da un'influenza avvicinano i loro libri.
   Si interroga un autore alla volta, con una pausa, e si salva anche il
   "non trovato" per non richiederlo a ogni giro. */
const axios = require('axios');

const API = 'https://www.wikidata.org/w/api.php';
const HEADERS = { 'User-Agent': 'Malachia/1.0 (biblioteca personale; uso privato)' };
const PROPRIETA = { P135: 'movimento', P101: 'ambito', P737: 'influenzato da', P1066: 'allievo di' };
const PAUSA_MS = 800;

async function chiama(params) {
  const r = await axios.get(API, { params: { format: 'json', ...params }, headers: HEADERS, timeout: 15000 });
  return r.data;
}

function valoriItem(claims, p) {
  return (claims?.[p] || []).map(c => c.mainsnak?.datavalue?.value?.id).filter(Boolean);
}

async function cercaAutore(nome) {
  const s = await chiama({ action: 'wbsearchentities', search: nome, language: 'it', uselang: 'it', type: 'item', limit: 5 });
  const ids = (s.search || []).map(x => x.id);
  if (!ids.length) return null;
  const e = await chiama({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims', languages: 'it|en' });
  // il primo candidato che sia una persona (P31 = Q5)
  for (const id of ids) {
    const ent = e.entities?.[id];
    if (valoriItem(ent?.claims, 'P31').includes('Q5')) return { id, claims: ent.claims };
  }
  return null;
}

async function etichette(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const e = await chiama({ action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'labels', languages: 'it|en' });
    for (const [id, ent] of Object.entries(e.entities || {})) {
      out[id] = ent.labels?.it?.value || ent.labels?.en?.value || id;
    }
  }
  return out;
}

let giro = null;
function statoGiro() { return giro; }

function avvia(db, { riprova = false } = {}) {
  if (giro?.in_corso) return giro;
  const autori = db.prepare(`SELECT DISTINCT a.id, a.name FROM authors a
      JOIN book_authors ba ON ba.author_id = a.id AND ba.role = 'author'
      JOIN books b ON b.id = ba.book_id AND b.status <> 'wishlist'
      ${riprova ? '' : 'WHERE a.wikidata_at IS NULL'} ORDER BY a.name`).all();
  giro = { in_corso: true, totale: autori.length, fatti: 0, trovati: 0, errori: 0, corrente: null, fermato: false };
  const upd = db.prepare(`UPDATE authors SET wikidata_id = ?, wikidata_props = ?, wikidata_at = datetime('now') WHERE id = ?`);
  (async () => {
    for (const a of autori) {
      if (giro.fermato) break;
      giro.corrente = a.name;
      try {
        const trovato = await cercaAutore(a.name);
        if (trovato) {
          const coppie = [];
          for (const p of Object.keys(PROPRIETA)) for (const v of valoriItem(trovato.claims, p)) coppie.push([p, v]);
          const nomi = coppie.length ? await etichette([...new Set(coppie.map(c => c[1]))]) : {};
          const props = coppie.map(([p, v]) => ({ p, id: v, label: nomi[v] || v, tipo: PROPRIETA[p] }));
          upd.run(trovato.id, JSON.stringify(props), a.id);
          giro.trovati++;
        } else {
          upd.run(null, '[]', a.id);
        }
      } catch {
        giro.errori++;
      }
      giro.fatti++;
      await new Promise(r => setTimeout(r, PAUSA_MS));
    }
    giro.in_corso = false;
    giro.corrente = null;
  })();
  return giro;
}

function ferma() { if (giro?.in_corso) giro.fermato = true; return giro; }

module.exports = { avvia, ferma, statoGiro };
