/* Normalizzazione di testi per confronti: titoli, nomi, parole. */

const ARTICOLI = new Set([
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', "l'", "un'",
  'the', 'a', 'an', 'les', 'der', 'die', 'das', 'el', 'los', 'las', 'o', 'os',
]);

function senzaAccenti(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/* Titolo ridotto all'essenziale: minuscolo, senza accenti, senza articolo
   iniziale, senza sottotitolo (dopo ":" o " - "), senza punteggiatura. */
function chiaveTitolo(t) {
  if (!t) return '';
  let s = senzaAccenti(t).toLowerCase();
  s = s.split(/\s*[:;]\s*|\s+[-–—]\s+/)[0];
  s = s.replace(/\b(vol(ume)?|tomo|parte|libro|book|band)\.?\s*([0-9]+|[ivxlc]+)\b.*$/, '').trim();
  s = s.replace(/^l['’]\s*/, '').replace(/['’]/g, ' ');
  s = s.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const parole = s.split(' ');
  if (parole.length > 1 && ARTICOLI.has(parole[0])) parole.shift();
  return parole.join(' ');
}

/* Numero di volume di un titolo, se c'è: "Storia del PCI vol. 2" → "2",
   "Discorsi parlamentari 1" → "1", "Tomo III" → "3". Due volumi diversi
   della stessa opera non sono due edizioni. */
const ROMANI = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
function numeroVolume(t) {
  const s = senzaAccenti(t).toLowerCase();
  const m = s.match(/\b(?:vol(?:ume)?\.?|tomo|parte|libro|book|band|t\.)\s*([0-9]+|[ivxl]+)\b/)
         || s.match(/\s([0-9]{1,2}|[ivx]{1,4})\s*$/);
  if (!m) return '';
  const v = m[1];
  return /^\d+$/.test(v) ? String(+v) : String(ROMANI[v] || v);
}

/* Lingua in codice di due lettere, da nomi italiani o inglesi o codici a tre. */
const LINGUE = {
  it: 'it', ita: 'it', italiano: 'it', italian: 'it',
  en: 'en', eng: 'en', inglese: 'en', english: 'en',
  fr: 'fr', fre: 'fr', fra: 'fr', francese: 'fr', french: 'fr',
  de: 'de', ger: 'de', deu: 'de', tedesco: 'de', german: 'de',
  es: 'es', spa: 'es', spagnolo: 'es', spanish: 'es',
  pt: 'pt', por: 'pt', portoghese: 'pt', portuguese: 'pt',
  la: 'la', lat: 'la', latino: 'la', latin: 'la',
  el: 'el', gre: 'el', ell: 'el', greco: 'el', greek: 'el', grc: 'grc',
  ru: 'ru', rus: 'ru', russo: 'ru', russian: 'ru',
};
function codiceLingua(l) {
  const s = senzaAccenti(l).toLowerCase().split(/[,;]/)[0].trim();
  return LINGUE[s] || s || '';
}

/* Nome di persona ridotto al cognome (l'ultima parola significativa),
   accettando sia "Nome Cognome" sia "Cognome, Nome". */
function chiaveNome(n) {
  if (!n) return '';
  const s = senzaAccenti(n).toLowerCase().trim();
  const cognome = s.includes(',') ? s.split(',')[0] : s.split(/\s+/).pop();
  return cognome.replace(/[^a-z]/g, '');
}

// Parole vuote italiane e inglesi (e qualche latina) per i confronti di testo
const PAROLE_VUOTE = new Set((
  'a ad al alla alle allo agli ai all anche avere che chi ci con col come contro cui da dal dalla ' +
  'dalle dallo dagli dai de dei del della delle dello degli di dove e ed era essere fra gli ha hanno ' +
  'il in nel nella nelle nello negli nei no non o per perche piu poi quale quali quando quanto quella ' +
  'quelle quello questa queste questo se sei si sia siamo sono su sua sue sui sul sulla sulle suo suoi ' +
  'tra tutti tutto un una uno vi volume volumi edizione opere opera scritti saggi saggio libro libri ' +
  'the of and to in for on with by from at as an or is are was be this that its into vol ed ' +
  'et cum ad de in est non'
).split(/\s+/));

/* Radice rozza di una parola italiana o inglese: toglie le desinenze più
   comuni, così "magia", "magico", "magiche" finiscono insieme. */
function radice(p) {
  if (p.length <= 4) return p;
  const desinenze = [
    'azioni', 'azione', 'amente', 'mente', 'ismo', 'ismi', 'ista', 'isti', 'iste',
    'ici', 'ico', 'ica', 'iche', 'ali', 'ale', 'ari', 'are', 'ere', 'ire', 'ità',
    'ations', 'ation', 'ings', 'ing', 'ies', 'ism', 'ist', 'ical', 'ic', 'es',
    'i', 'e', 'o', 'a', 's',
  ];
  for (const d of desinenze) {
    if (p.endsWith(d) && p.length - d.length >= 4) return p.slice(0, -d.length);
  }
  return p;
}

/* Parole significative di un testo, ridotte a radice. */
function parole(testo) {
  return senzaAccenti(testo).toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(p => p.length > 2 && !PAROLE_VUOTE.has(p) && !/^\d+$/.test(p))
    .map(radice);
}

module.exports = { chiaveTitolo, chiaveNome, parole, senzaAccenti, numeroVolume, codiceLingua };
