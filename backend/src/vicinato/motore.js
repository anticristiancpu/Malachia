/* ══════════════════════════════════════════════════════════════════════════
   Il motore del buon vicinato.

   1. Somiglianza fra libri: prodotto dei vettori di segni (vedi profili.js)
      più la somiglianza Dewey e i legami espliciti fra libri correlati.
   2. Fila: un unico percorso attraverso tutti i libri in cui ogni libro sta
      il più vicino possibile ai suoi due vicini. Si parte unendo le coppie
      più affini in catene (come si fa per i percorsi brevi), si saldano le
      catene fra loro dai capi più simili, poi si migliora il percorso
      invertendone dei tratti finché conviene (2-opt).
      I libri fissati restano attaccati al vicino che hanno a sinistra.
   3. Sezioni: la fila si taglia dove l'affinità fra ciò che sta prima e ciò
      che sta dopo crolla, con sezioni né troppo piccole né troppo grandi.
   4. Nomi: per ogni sezione i segni che la distinguono dalle altre.
   ══════════════════════════════════════════════════════════════════════════ */
const { leggiPesi, caricaLibri, costruisciProfili, vettori, simDewey } = require('./profili');

const K_VICINI = 20;           // vicini considerati per libro
const SOGLIA_DF = 400;         // segni più comuni di così non creano coppie

function preparaModello(db) {
  const pesi = leggiPesi(db);
  const libri = caricaLibri(db);
  const { profili, etichette } = costruisciProfili(db, libri, pesi);
  const { vett, df } = vettori(profili);
  const perId = new Map(libri.map(l => [l.id, l]));
  const correlati = new Set();
  try {
    for (const r of db.prepare('SELECT book_id, related_id FROM related_books').all()) {
      correlati.add(r.book_id + '|' + r.related_id);
      correlati.add(r.related_id + '|' + r.book_id);
    }
  } catch {}
  const cache = new Map();
  function sim(a, b) {
    if (a === b) return 1;
    const k = a < b ? a + '|' + b : b + '|' + a;
    if (cache.has(k)) return cache.get(k);
    const va = vett.get(a), vb = vett.get(b);
    let s = 0;
    if (va && vb) {
      const [p, q] = va.size < vb.size ? [va, vb] : [vb, va];
      for (const [t, x] of p) { const y = q.get(t); if (y) s += x * y; }
    }
    s += pesi.dewey * 0.25 * simDewey(perId.get(a)?.dewey, perId.get(b)?.dewey);
    if (correlati.has(a + '|' + b)) s += 0.5;
    if (cache.size < 2_000_000) cache.set(k, s);
    return s;
  }
  return { libri, perId, vett, df, etichette, sim, pesi };
}

/* Per ogni libro i K più affini, con un indice invertito sui segni. */
function viciniPiuSimili(modello, k = K_VICINI) {
  const { libri, vett, df, sim } = modello;
  const perSegno = new Map();
  for (const [id, v] of vett) {
    for (const s of v.keys()) {
      if ((df.get(s) || 0) > SOGLIA_DF) continue;
      if (!perSegno.has(s)) perSegno.set(s, []);
      perSegno.get(s).push(id);
    }
  }
  const knn = new Map();
  const conDewey = libri.filter(l => l.dewey);
  for (const l of libri) {
    const candidati = new Set();
    for (const s of (vett.get(l.id) || new Map()).keys()) {
      for (const altro of perSegno.get(s) || []) if (altro !== l.id) candidati.add(altro);
    }
    if (l.dewey) {
      const pref = String(l.dewey).slice(0, 2);
      for (const d of conDewey) if (d.id !== l.id && String(d.dewey).startsWith(pref)) candidati.add(d.id);
    }
    const punteggi = [...candidati].map(c => [c, sim(l.id, c)]).filter(([, s]) => s > 0);
    punteggi.sort((a, b) => b[1] - a[1]);
    knn.set(l.id, punteggi.slice(0, k));
  }
  return knn;
}

/* ── La fila ────────────────────────────────────────────────────────── */
function costruisciFila(modello, { filaAttuale = [], fissati = new Set() } = {}) {
  const { libri, sim } = modello;
  if (libri.length <= 2) return libri.map(l => l.id);
  const knn = viciniPiuSimili(modello);

  // legami obbligati: un libro fissato resta col suo vicino di sinistra attuale
  const obbligati = new Set();
  const presenti = new Set(libri.map(l => l.id));
  const fila0 = filaAttuale.filter(id => presenti.has(id));
  for (let i = 1; i < fila0.length; i++) {
    if (fissati.has(fila0[i])) obbligati.add(fila0[i - 1] + '|' + fila0[i]);
  }

  // 1. catene: si aggiungono gli archi dal più affine, finché ogni libro ha
  //    al massimo due vicini e non si chiudono anelli
  const grado = new Map(libri.map(l => [l.id, 0]));
  const adiac = new Map(libri.map(l => [l.id, []]));
  const padre = new Map(libri.map(l => [l.id, l.id]));
  const trova = x => { while (padre.get(x) !== x) { padre.set(x, padre.get(padre.get(x))); x = padre.get(x); } return x; };
  const collega = (a, b) => {
    if (grado.get(a) >= 2 || grado.get(b) >= 2) return false;
    const ra = trova(a), rb = trova(b);
    if (ra === rb) return false;
    padre.set(ra, rb);
    grado.set(a, grado.get(a) + 1); grado.set(b, grado.get(b) + 1);
    adiac.get(a).push(b); adiac.get(b).push(a);
    return true;
  };
  for (const coppia of obbligati) { const [a, b] = coppia.split('|'); collega(a, b); }
  const archi = [];
  for (const [a, lista] of knn) for (const [b, s] of lista) if (a < b) archi.push([a, b, s]);
  archi.sort((x, y) => y[2] - x[2]);
  for (const [a, b] of archi) collega(a, b);

  // 2. le catene, ciascuna dall'uno all'altro capo
  const visti = new Set();
  const catene = [];
  for (const l of libri) {
    if (visti.has(l.id) || grado.get(l.id) === 2) continue;
    const catena = [];
    let prec = null, cur = l.id;
    while (cur && !visti.has(cur)) {
      visti.add(cur); catena.push(cur);
      const succ = adiac.get(cur).find(x => x !== prec && !visti.has(x));
      prec = cur; cur = succ;
    }
    catene.push(catena);
  }
  for (const l of libri) if (!visti.has(l.id)) { visti.add(l.id); catene.push([l.id]); } // non dovrebbe capitare

  // 3. saldatura delle catene: si parte dalla più lunga e si attacca a uno
  //    dei due capi la catena il cui capo è più affine
  catene.sort((a, b) => b.length - a.length);
  let fila = catene.shift();
  const restanti = new Set(catene.map((_, i) => i));
  const capi = i => [catene[i][0], catene[i][catene[i].length - 1]];
  while (restanti.size) {
    const sx = fila[0], dx = fila[fila.length - 1];
    let meglio = null;
    for (const i of restanti) {
      const [a, b] = capi(i);
      for (const [lato, capoFila] of [['dx', dx], ['sx', sx]]) {
        for (const [verso, capoCatena] of [['dritta', a], ['rovescia', b]]) {
          const s = sim(capoFila, capoCatena);
          if (!meglio || s > meglio.s) meglio = { i, lato, verso, s };
        }
      }
      if (restanti.size > 300 && meglio?.s > 0.3) break; // biblioteche grandi: basta un buon candidato
    }
    let c = catene[meglio.i];
    if (meglio.lato === 'dx') { if (meglio.verso === 'rovescia') c = [...c].reverse(); fila = fila.concat(c); }
    else { if (meglio.verso === 'dritta') c = [...c].reverse(); fila = c.concat(fila); }
    restanti.delete(meglio.i);
  }

  // 4. 2-opt sui vicini più affini: inverte il tratto fra due archi se così
  //    la somma delle affinità sui due punti di giunzione cresce
  const fisso = (a, b) => obbligati.has(a + '|' + b) || obbligati.has(b + '|' + a);
  const pos = new Map();
  const aggiornaPos = () => fila.forEach((id, i) => pos.set(id, i));
  aggiornaPos();
  for (let giro = 0; giro < 4; giro++) {
    let migliorato = false;
    for (let i = 0; i < fila.length - 1; i++) {
      const a = fila[i], b = fila[i + 1];
      if (fisso(a, b)) continue;
      for (const [c] of knn.get(a) || []) {
        const j = pos.get(c);
        if (j === undefined || j <= i + 1 || j >= fila.length - 1) continue;
        const d = fila[j + 1];
        if (fisso(c, d)) continue;
        // il tratto i+1..j contiene archi obbligati? invertirlo li conserva
        const prima = sim(a, b) + sim(c, d);
        const dopo = sim(a, c) + sim(b, d);
        if (dopo > prima + 1e-9) {
          const tratto = fila.slice(i + 1, j + 1).reverse();
          fila.splice(i + 1, tratto.length, ...tratto);
          tratto.forEach((id, k) => pos.set(id, i + 1 + k));
          migliorato = true;
          break;
        }
      }
    }
    if (!migliorato) break;
  }
  return ordinaVolumi(fila, modello);
}

/* Dentro una serie di volumi della stessa opera, contigui nella fila, l'ordine
   è quello dei numeri: vol. 1, 2, 3… e non quello trovato dalla somiglianza. */
function ordinaVolumi(fila, { perId }) {
  const { chiaveTitolo, numeroVolume } = require('../services/testo');
  const chiave = id => {
    const l = perId.get(id);
    if (!l) return null;
    const n = parseFloat(l.series_volume) || parseFloat(numeroVolume(l.title || ''));
    const gruppo = l.series_name ? 's:' + l.series_name.toLowerCase() : 't:' + chiaveTitolo(l.title);
    // un volume senza numero resta nel gruppo, in fondo
    return { gruppo, n: Number.isFinite(n) ? n : Infinity, numerato: Number.isFinite(n) };
  };
  const out = [...fila];
  let i = 0;
  while (i < out.length) {
    const k = chiave(out[i]);
    let j = i + 1;
    while (k && j < out.length && chiave(out[j])?.gruppo === k.gruppo) j++;
    const tratto = out.slice(i, j);
    if (tratto.length > 1 && tratto.some(id => chiave(id).numerato)) {
      out.splice(i, tratto.length, ...tratto.sort((a, b) => chiave(a).n - chiave(b).n));
    }
    i = j;
  }
  return out;
}

/* ── Sezioni ────────────────────────────────────────────────────────── */
/* Affinità attraverso il confine fra la posizione i e i+1: media fra i
   tre libri prima e i tre dopo, meno sensibile a un singolo libro strano. */
function affinitaConfini(fila, sim, w = 3) {
  const out = [];
  for (let i = 0; i < fila.length - 1; i++) {
    let s = 0, n = 0;
    for (let a = Math.max(0, i - w + 1); a <= i; a++) {
      for (let b = i + 1; b <= Math.min(fila.length - 1, i + w); b++) { s += sim(fila[a], fila[b]); n++; }
    }
    out.push(n ? s / n : 0);
  }
  return out;
}

/* Tagli ottimi: programmazione dinamica sui confini, con sezioni lunghe fra
   min e max. Un taglio "costa" l'affinità che spezza meno la mediana: i
   punti più deboli della fila diventano tagli, quelli forti no. */
function tagliaSezioni(fila, sim, { min = 12, max = 60 } = {}) {
  const n = fila.length;
  if (n <= max) return [[0, n]];
  const conf = affinitaConfini(fila, sim);
  const ordinati = [...conf].sort((a, b) => a - b);
  const lambda = ordinati[Math.floor(ordinati.length * 0.5)];
  const costo = i => conf[i - 1] - lambda;   // taglio prima della posizione i
  const f = new Array(n + 1).fill(Infinity);
  const da = new Array(n + 1).fill(-1);
  f[0] = 0;
  for (let j = min; j <= n; j++) {
    for (let i = Math.max(0, j - max); i <= j - min; i++) {
      if (f[i] === Infinity) continue;
      const c = f[i] + (j < n ? costo(j) : 0);
      if (c < f[j]) { f[j] = c; da[j] = i; }
    }
  }
  if (f[n] === Infinity) {
    // lunghezze impossibili da rispettare: si divide in parti uguali
    const parti = Math.ceil(n / max);
    const passo = Math.ceil(n / parti);
    const r = [];
    for (let i = 0; i < n; i += passo) r.push([i, Math.min(n, i + passo)]);
    return r;
  }
  const tagli = [];
  for (let j = n; j > 0; j = da[j]) tagli.unshift([da[j], j]);
  return tagli;
}

/* ── Nomi delle sezioni ─────────────────────────────────────────────── */
// quanto conta ciascun tipo di segno nel dare il nome a una sezione
const PRIORITA = { 'sp:': 1.3, 'dl:': 1.4, 'sg:': 1.0, 'tg:': 1.2, 'ex:': 0.9, 'sc:': 1.1, 'wd:': 0.9,
                   'se:': 0.7, 'au:': 0.5, 'co:': 0.35, 'w:': 0.3 };
const prio = s => PRIORITA[s.slice(0, 3)] ?? PRIORITA[s.slice(0, 2)];

function nomina(modello, sezioni) {
  const { vett, etichette, perId } = modello;
  const conta = sezioni.map(ids => {
    const m = new Map();
    for (const id of ids) {
      for (const s of (vett.get(id) || new Map()).keys()) {
        if (!etichette.has(s) || !prio(s)) continue;
        m.set(s, (m.get(s) || 0) + 1);
      }
      const d = perId.get(id)?.dewey;
      if (d && etichette.has('dl:' + String(d).slice(0, 3))) {
        const s = 'dl:' + String(d).slice(0, 3);
        m.set(s, (m.get(s) || 0) + 1);
      }
    }
    return m;
  });
  const quanteSezioni = new Map();
  for (const m of conta) for (const s of m.keys()) quanteSezioni.set(s, (quanteSezioni.get(s) || 0) + 1);
  const S = sezioni.length;
  return sezioni.map((ids, i) => {
    const candidati = [...conta[i]].map(([s, n]) => {
      const tf = n / ids.length;
      const idf = Math.log((S + 1) / (quanteSezioni.get(s) || 1));
      return { s, punti: tf * idf * prio(s) * (n >= 2 ? 1 : 0.3), n };
    }).filter(c => c.punti > 0 && (c.n >= 2 || !c.s.startsWith("w:"))).sort((a, b) => b.punti - a.punti);
    const scelti = [];
    const visti = new Set();
    for (const c of candidati) {
      const testo = etichette.get(c.s);
      const k = testo.toLowerCase();
      if (visti.has(k) || [...visti].some(v => v.includes(k) || k.includes(v))) continue;
      visti.add(k); scelti.push({ segno: c.s, testo, n: c.n });
      if (scelti.length === 3 || (scelti.length === 2 && c.n < 2)) break;
    }
    const nome = scelti.length ? scelti.map(x => x.testo).join(' · ') : `Sezione ${i + 1}`;
    return { nome, termini: scelti };
  });
}

/* Perché due libri stanno vicini: i segni leggibili che condividono. */
function motivi(modello, a, b, max = 4) {
  const { vett, etichette } = modello;
  const va = vett.get(a), vb = vett.get(b);
  const out = [];
  if (va && vb) {
    const comuni = [];
    for (const [s, x] of va) { const y = vb.get(s); if (y && etichette.get(s)) comuni.push([s, x * y]); }
    comuni.sort((p, q) => q[1] - p[1]);
    for (const [s] of comuni) {
      const t = etichette.get(s);
      if (!out.includes(t)) out.push(t);
      if (out.length >= max) break;
    }
  }
  const da = modello.perId.get(a)?.dewey, db = modello.perId.get(b)?.dewey;
  if (out.length < max && simDewey(da, db) >= 0.6) out.push(`Dewey ${String(da).slice(0, 3)}`);
  return out;
}

module.exports = { preparaModello, costruisciFila, tagliaSezioni, nomina, motivi, viciniPiuSimili };
