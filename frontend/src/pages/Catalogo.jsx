import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  arricchimento as arrApi, importazione as impApi, works as worksApi, cestino as cestinoApi, settings as settingsApi,
} from '../api/index.js';
import BookCover from '../components/BookCover.jsx';
import { useToast } from '../components/Toast.jsx';

/* ══════════════════════════════════════════════════════════════════════════
   Catalogo: la manutenzione dei dati.
     Completa  riempie i campi vuoti da SBN, Google Books e Open Library
     Importa   file da Goodreads, LibraryThing, Malachia o un CSV qualsiasi
     Opere     edizioni e traduzioni dello stesso libro sotto una voce sola
     Cestino   i libri eliminati, ripristinabili
   ══════════════════════════════════════════════════════════════════════════ */

const SCHEDE = [
  { k: 'completa', t: 'Completa i dati' },
  { k: 'importa', t: 'Importa' },
  { k: 'opere', t: 'Opere ed edizioni' },
  { k: 'cestino', t: 'Cestino' },
];

const RELAZIONI = {
  originale: 'Originale', traduzione: 'Traduzione', nuova_edizione: 'Nuova edizione',
  edizione_critica: 'Edizione critica', adattamento: 'Adattamento', antologia: 'In antologia',
};

function quando(s) {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleString('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/* ── Completa i dati ──────────────────────────────────────────────────── */
function Completa() {
  const toast = useToast();
  const navigate = useNavigate();
  const [r, setR] = useState(null);
  const [scelti, setScelti] = useState(new Set(['subjects', 'dewey', 'collana', 'uniform_title', 'original_language', 'synopsis', 'pages', 'publisher_place']));
  const [riprova, setRiprova] = useState(false);
  const [registro, setRegistro] = useState(null);
  const timer = useRef(null);

  const carica = useCallback(async () => {
    const x = await arrApi.riepilogo();
    setR(x);
    clearTimeout(timer.current);
    if (x.giro?.in_corso) timer.current = setTimeout(carica, 2000);
    else arrApi.registro({ limit: 60 }).then(setRegistro);
  }, []);
  useEffect(() => { carica(); return () => clearTimeout(timer.current); }, [carica]);

  const avvia = async () => {
    try { await arrApi.avvia({ campi: [...scelti], riprova }); carica(); }
    catch (e) { toast(e.response?.data?.error || e.response?.data?.errore || 'Non avviato', 'error'); }
  };
  const annullaGiro = async (run_id) => {
    if (!window.confirm('Riportare a vuoto i campi riempiti in questo giro? (Quelli che hai poi cambiato a mano restano.)')) return;
    const x = await arrApi.annulla({ run_id });
    toast(`${x.annullati} campi riportati indietro${x.cambiati ? `, ${x.cambiati} lasciati perché modificati` : ''}`, 'success');
    carica();
  };
  if (!r) return <div className="m-spinner"/>;
  const g = r.giro;
  const toggle = k => { const s = new Set(scelti); s.has(k) ? s.delete(k) : s.add(k); setScelti(s); };

  return (
    <div>
      <div className="st-testo">
        Malachia cerca ogni libro nel catalogo SBN (soggetti, Dewey, collana, titolo originale), poi in Google Books
        e Open Library, e riempie <strong>solo i campi vuoti</strong>: niente di quello che hai scritto viene toccato.
        Ogni valore aggiunto è registrato e si può annullare.
      </div>

      <div className="st-pannello" style={{ marginTop: 16 }}>
        <div className="m-eyebrow m-eyebrow-light">Cosa manca · su {r.totale} libri</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '8px 22px', marginTop: 12 }}>
          {Object.entries(r.campi).map(([k, nome]) => {
            const manca = r.mancanti[k] || 0;
            return (
              <label key={k} className="st-riga" style={{ cursor: 'pointer', gap: 8 }}>
                <input type="checkbox" checked={scelti.has(k)} onChange={() => toggle(k)}/>
                <span style={{ flex: 1 }}>
                  <span className="st-testo">{nome}</span>
                  <div className="st-barra" style={{ marginTop: 3 }}><span style={{ width: `${(1 - manca / Math.max(1, r.totale)) * 100}%` }}/></div>
                </span>
                <span className="m-mono st-piccolo st-muto" style={{ width: 46, textAlign: 'right' }}>{manca}</span>
              </label>
            );
          })}
        </div>
        <div className="st-riga" style={{ marginTop: 16 }}>
          <label className="st-riga st-piccolo st-muto" style={{ gap: 6 }}>
            <input type="checkbox" checked={riprova} onChange={e => setRiprova(e.target.checked)}/>
            riprova anche i libri già cercati ({r.totale - r.mai_completati})
          </label>
          <span className="st-spazio"/>
          {g?.in_corso
            ? <button className="m-btn" onClick={() => arrApi.ferma().then(carica)}>Ferma</button>
            : <button className="m-btn m-btn-gold" onClick={avvia} disabled={!scelti.size}>Completa il catalogo</button>}
        </div>
        {g && (
          <div style={{ marginTop: 14 }}>
            <div className="st-barra"><span style={{ width: `${(g.fatti / Math.max(1, g.totale)) * 100}%` }}/></div>
            <div className="st-riga st-piccolo st-muto" style={{ marginTop: 5 }}>
              <span>{g.in_corso ? `In corso: ${g.fatti} di ${g.totale}` : `${g.fermato ? 'Fermato' : 'Finito'}: ${g.fatti} di ${g.totale}`}
                {' · '}{g.con_modifiche} libri arricchiti, {g.campi_riempiti} campi riempiti</span>
              <span className="st-spazio"/>
              {g.in_corso && g.corrente && <em>{g.corrente}</em>}
            </div>
            {g.errori?.length > 0 && <div className="st-piccolo st-rosso" style={{ marginTop: 4 }}>{g.errori.slice(-3).join(' · ')}</div>}
          </div>
        )}
      </div>

      {registro?.giri?.length > 0 && (
        <div className="st-pannello">
          <div className="m-eyebrow m-eyebrow-light">Giri fatti</div>
          <table className="m-table" style={{ marginTop: 8 }}>
            <thead><tr><th>Quando</th><th>Libri</th><th>Campi</th><th></th></tr></thead>
            <tbody>{registro.giri.map(x => (
              <tr key={x.run_id}>
                <td className="st-piccolo">{quando(x.a)}</td><td>{x.libri}</td>
                <td>{x.campi}{x.annullati ? <span className="st-muto st-piccolo"> ({x.annullati} annullati)</span> : ''}</td>
                <td style={{ textAlign: 'right' }}>{x.annullati < x.campi &&
                  <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => annullaGiro(x.run_id)}>Annulla il giro</button>}</td>
              </tr>))}</tbody>
          </table>
          <div className="m-eyebrow" style={{ marginTop: 16 }}>Ultimi valori aggiunti</div>
          <table className="m-table" style={{ marginTop: 6 }}>
            <tbody>{registro.righe.map(x => (
              <tr key={x.id} style={{ opacity: x.undone ? 0.45 : 1 }}>
                <td><span className="st-link" onClick={() => navigate(`/libro/${x.book_id}`)}>{x.title}</span></td>
                <td className="st-piccolo st-muto">{r.campi[x.field] || x.field}</td>
                <td className="st-piccolo" style={{ maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.new_value}</td>
                <td className="st-piccolo st-muto">{x.source}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Importa ──────────────────────────────────────────────────────────── */
function Importa() {
  const toast = useToast();
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [formato, setFormato] = useState('');
  const [a, setA] = useState(null);
  const [strategia, setStrategia] = useState('salta');
  const [decisioni, setDecisioni] = useState({});
  const [esito, setEsito] = useState(null);
  const [lavoro, setLavoro] = useState(false);
  const [storico, setStorico] = useState([]);
  const caricaStorico = () => impApi.storico().then(setStorico).catch(() => {});
  useEffect(() => { caricaStorico(); }, []);

  const leggi = async (f, fm = formato) => {
    setFile(f); setA(null); setEsito(null); setDecisioni({}); setLavoro(true);
    try { setA(await impApi.anteprima(f, fm || undefined)); }
    catch (e) { toast(e.response?.data?.error || 'File non leggibile', 'error'); }
    setLavoro(false);
  };
  const conferma = async () => {
    setLavoro(true);
    try {
      const r = await impApi.conferma({ token: a.token, strategia, decisioni });
      setEsito(r); setA(null); caricaStorico();
      toast(`Importati: ${r.creati} nuovi, ${r.aggiornati} aggiornati`, 'success', 5000);
    } catch (e) { toast(e.response?.data?.error || e.response?.data?.errore || 'Importazione non riuscita', 'error'); }
    setLavoro(false);
  };

  const FORMATI = { goodreads: 'Goodreads', librarything: 'LibraryThing', malachia: 'Malachia', csv: 'CSV generico' };
  return (
    <div>
      <div className="st-testo">
        Carica un CSV o TSV esportato da Goodreads, LibraryThing o da un foglio di calcolo. Il formato e il separatore
        si riconoscono da soli; gli ISBN vengono controllati, i doppioni cercati per ISBN o per titolo e autore.
        Prima di importare vedi cosa succederà riga per riga.
      </div>
      <div className="st-pannello st-riga" style={{ marginTop: 14 }}>
        <input type="file" accept=".csv,.tsv,.txt" onChange={e => e.target.files[0] && leggi(e.target.files[0])}/>
        <select className="m-input" value={formato} onChange={e => { setFormato(e.target.value); if (file) leggi(file, e.target.value); }}>
          <option value="">Formato: riconosci da solo</option>
          {Object.entries(FORMATI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <span className="st-spazio"/>
        <a className="st-piccolo st-oro" href="/api/importazione/modello.csv">modello CSV</a>
      </div>
      {lavoro && <div style={{ padding: 20 }}><div className="m-spinner"/></div>}

      {a && (
        <div className="st-pannello">
          <div className="st-riga">
            <div className="st-cifre" style={{ flex: 1 }}>
              <div><div className="st-num">{a.totale}</div><div className="st-num-et">righe · {FORMATI[a.formato] || a.formato}</div></div>
              <div><div className="st-num">{a.doppioni}</div><div className="st-num-et">già presenti</div></div>
              <div><div className="st-num">{a.con_problemi}</div><div className="st-num-et">con avvisi</div></div>
            </div>
          </div>
          <div className="st-piccolo st-muto" style={{ marginTop: 10 }}>
            Colonne lette: {Object.entries(a.colonne).map(([k, v]) => `${v} → ${k}`).join(' · ')}
            {a.colonne_ignorate?.length ? <> · ignorate: {a.colonne_ignorate.join(', ')}</> : null}
          </div>
          {a.doppioni > 0 && (
            <div className="st-riga" style={{ marginTop: 12 }}>
              <span className="st-testo">Per i libri già presenti:</span>
              {[['salta', 'lasciali stare'], ['aggiorna', 'riempi i campi vuoti'], ['crea', 'crea comunque']].map(([k, t]) => (
                <button key={k} className={'m-chip' + (strategia === k ? ' active' : '')} onClick={() => setStrategia(k)}>{t}</button>
              ))}
            </div>
          )}
          <div style={{ maxHeight: '46vh', overflowY: 'auto', marginTop: 12 }}>
            <table className="m-table">
              <thead><tr><th>#</th><th>Titolo</th><th>Autori</th><th>Anno</th><th>ISBN</th><th>Esito</th></tr></thead>
              <tbody>{a.righe.map(r => {
                const az = decisioni[r.riga] || (r.doppione ? strategia : 'crea');
                return (
                  <tr key={r.riga}>
                    <td className="m-mono st-piccolo">{r.riga}</td>
                    <td>{r.title || <em className="st-rosso">senza titolo</em>}
                      {r.problemi?.length > 0 && <div className="st-piccolo st-rosso">{r.problemi.join(' · ')}</div>}</td>
                    <td className="st-piccolo">{r.autori}</td>
                    <td className="st-piccolo">{r.year}</td>
                    <td className="m-mono st-piccolo">{r.isbn13}</td>
                    <td className="st-piccolo">
                      {r.doppione ? (
                        <>
                          <div className="st-oro">{r.doppione.motivo}{r.doppione.title ? `: ${r.doppione.title}` : ''}</div>
                          <select className="m-input" style={{ padding: '2px 4px', fontSize: 12 }} value={az}
                            onChange={e => setDecisioni({ ...decisioni, [r.riga]: e.target.value })}>
                            <option value="salta">salta</option>
                            <option value="aggiorna">aggiorna</option>
                            <option value="crea">crea</option>
                          </select>
                        </>
                      ) : <span className="st-verde">nuovo</span>}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <div className="st-riga" style={{ marginTop: 14 }}>
            <span className="st-spazio"/>
            <button className="m-btn m-btn-ghost" onClick={() => setA(null)}>Annulla</button>
            <button className="m-btn m-btn-gold" onClick={conferma} disabled={lavoro}>Importa {a.totale} righe</button>
          </div>
        </div>
      )}

      {esito && (
        <div className="st-pannello">
          <div className="m-eyebrow m-eyebrow-light">Fatto</div>
          <div className="st-testo" style={{ marginTop: 6 }}>
            {esito.creati} creati · {esito.aggiornati} aggiornati · {esito.saltati} saltati · {esito.falliti} con errori.
            I nuovi libri di carta sono fra quelli da collocare nel <a className="st-oro" href="/vicinato?s=collocare">buon vicinato</a>.
          </div>
        </div>
      )}

      {storico.length > 0 && (
        <div className="st-pannello">
          <div className="m-eyebrow m-eyebrow-light">Importazioni precedenti</div>
          <table className="m-table" style={{ marginTop: 6 }}>
            <thead><tr><th>Quando</th><th>File</th><th>Creati</th><th>Aggiornati</th><th>Saltati</th><th>Errori</th><th></th></tr></thead>
            <tbody>{storico.map(s => (
              <tr key={s.id}>
                <td className="st-piccolo">{quando(s.at)}</td><td className="st-piccolo">{s.filename} <span className="st-muto">({s.source})</span></td>
                <td>{s.created}</td><td>{s.updated}</td><td>{s.skipped}</td>
                <td className={s.failed ? 'st-rosso' : ''}>{s.failed}</td>
                <td><a className="st-oro st-piccolo" href={`/api/importazione/${s.id}/report.csv`}>rapporto</a></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ── Opere ed edizioni ────────────────────────────────────────────────── */
function Opere() {
  const toast = useToast();
  const navigate = useNavigate();
  const [proposte, setProposte] = useState(null);
  const [opere, setOpere] = useState(null);
  const [cerca, setCerca] = useState('');
  const [rel, setRel] = useState({});
  const carica = useCallback(() => {
    worksApi.proposte().then(setProposte);
    worksApi.list(cerca || undefined).then(setOpere);
  }, [cerca]);
  useEffect(() => { carica(); }, [carica]);

  const unisci = async (p) => {
    const libri = p.libri.map(l => ({ book_id: l.id, relation: rel[l.id] || l.relazione_proposta }));
    if (p.opera_esistente) {
      for (const l of libri) await worksApi.aggiungi(p.opera_esistente.id, l.book_id, l.relation);
    } else {
      const orig = p.libri.find(l => (rel[l.id] || l.relazione_proposta) === 'originale');
      await worksApi.create({
        title: p.titolo, original_title: p.titolo_originale || orig?.title || null,
        original_language: p.lingua_originale || null, year: orig?.year || null, libri,
      });
    }
    toast('Edizioni riunite sotto una voce', 'success'); carica();
  };
  const ignora = async (p) => { await worksApi.ignora(p.firma); carica(); };

  return (
    <div>
      <div className="st-testo">
        Un'opera raccoglie le sue edizioni: l'originale, le traduzioni, le nuove edizioni. Malachia propone i gruppi
        trovando libri dello stesso autore con lo stesso titolo (o titolo originale); confermi tu.
      </div>
      {proposte && proposte.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="m-eyebrow m-eyebrow-light">Da riunire · {proposte.length}</div>
          {proposte.map(p => (
            <div key={p.firma} className="st-pannello" style={{ marginTop: 10 }}>
              <div className="st-riga">
                <span className="st-testo" style={{ fontSize: 17 }}>{p.titolo}</span>
                <span className="st-muto st-piccolo" style={{ fontStyle: 'italic' }}>{p.autore}</span>
                {p.opera_esistente && <span className="st-etichetta oro">si aggiunge a «{p.opera_esistente.title}»</span>}
                <span className="st-spazio"/>
                <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => ignora(p)}>Non sono la stessa opera</button>
                <button className="m-btn m-btn-gold m-btn-sm" onClick={() => unisci(p)}>Riunisci</button>
              </div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 10 }}>
                {p.libri.map(l => (
                  <div key={l.id} style={{ width: 150 }}>
                    <BookCover book={l} w={60} h={88} onClick={() => navigate(`/libro/${l.id}`)}/>
                    <div className="st-piccolo st-testo" style={{ marginTop: 4 }}>{l.title}</div>
                    <div className="st-piccolo st-muto">{[l.publisher, l.year, l.language].filter(Boolean).join(' · ')}</div>
                    <select className="m-input" style={{ padding: '2px 4px', fontSize: 12, marginTop: 4, width: '100%' }}
                      value={rel[l.id] || l.relazione_proposta} onChange={e => setRel({ ...rel, [l.id]: e.target.value })}>
                      {Object.entries(RELAZIONI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {proposte && !proposte.length && <div className="st-pannello st-muto st-testo" style={{ marginTop: 14 }}>Nessuna nuova proposta.</div>}

      <div className="st-riga" style={{ marginTop: 26 }}>
        <div className="m-eyebrow m-eyebrow-light">Opere · {opere?.length || 0}</div>
        <span className="st-spazio"/>
        <input className="m-input" placeholder="Cerca un'opera…" value={cerca} onChange={e => setCerca(e.target.value)}/>
      </div>
      <table className="m-table" style={{ marginTop: 8 }}>
        <thead><tr><th>Opera</th><th>Autore</th><th>Edizioni</th></tr></thead>
        <tbody>{(opere || []).map(o => (
          <tr key={o.id}>
            <td>{o.title}{o.original_title && o.original_title !== o.title && <span className="st-muto st-piccolo"> · {o.original_title}</span>}</td>
            <td className="st-piccolo">{o.author}</td>
            <td>{o.editions}</td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}

/* ── Cestino ──────────────────────────────────────────────────────────── */
function Cestino() {
  const toast = useToast();
  const navigate = useNavigate();
  const [c, setC] = useState(null);
  const carica = useCallback(() => cestinoApi.list().then(setC), []);
  useEffect(() => { carica(); }, [carica]);
  const ripristina = async (v) => {
    try {
      const r = await cestinoApi.ripristina(v.id);
      toast(`«${v.titolo}» è tornato in libreria`, 'success');
      if (r.saltati?.length) toast(`Non ripristinati: ${r.saltati.join(', ')}`, 'info', 6000);
      carica();
    } catch (e) { toast(e.response?.data?.error || 'Ripristino non riuscito', 'error'); }
  };
  const elimina = async (v) => {
    if (!window.confirm(`Eliminare definitivamente «${v.titolo}»? Non si potrà più recuperare.`)) return;
    await cestinoApi.elimina(v.id); carica();
  };
  const svuota = async () => {
    if (!window.confirm(`Eliminare definitivamente tutti i ${c.voci.length} libri nel cestino? Non si potranno più recuperare.`)) return;
    await cestinoApi.svuota(); toast('Cestino svuotato'); carica();
  };
  if (!c) return <div className="m-spinner"/>;
  return (
    <div>
      <div className="st-riga">
        <span className="st-testo">
          I libri eliminati restano qui con note, letture, copie e posti negli scaffali.
          {c.giorni ? ` Dopo ${c.giorni} giorni spariscono da soli.` : ' Restano finché non svuoti il cestino.'}
        </span>
        <span className="st-spazio"/>
        {c.voci.length > 0 && <button className="m-btn m-btn-ghost m-btn-sm" onClick={svuota}>Svuota il cestino</button>}
      </div>
      {!c.voci.length ? <div className="st-pannello st-muto st-testo" style={{ marginTop: 14 }}>Il cestino è vuoto.</div> : (
        <table className="m-table" style={{ marginTop: 12 }}>
          <thead><tr><th></th><th>Libro</th><th>Eliminato</th><th>Con sé</th><th></th></tr></thead>
          <tbody>{c.voci.map(v => (
            <tr key={v.id}>
              <td style={{ width: 44 }}><BookCover book={{ id: v.book_id, title: v.titolo, cover_local: v.cover_local, cover_url: v.cover_url }} w={32} h={46}/></td>
              <td>{v.titolo}<div className="st-piccolo st-muto">{[v.autori, v.publisher, v.year].filter(Boolean).join(' · ')}</div></td>
              <td className="st-piccolo">{quando(v.eliminato_at)}</td>
              <td className="st-piccolo st-muto">{[v.note && `${v.note} note`, v.copie && `${v.copie} copie`].filter(Boolean).join(', ')}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <button className="m-btn m-btn-gold m-btn-sm" onClick={() => ripristina(v)}>Ripristina</button>{' '}
                <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => elimina(v)}>Elimina per sempre</button>
              </td>
            </tr>))}</tbody>
        </table>
      )}
      <div className="st-riga st-piccolo st-muto" style={{ marginTop: 14 }}>
        <span>Conserva i libri eliminati per</span>
        <select className="m-input" style={{ padding: '2px 6px', fontSize: 12 }} value={c.giorni}
          onChange={async e => { await settingsApi.save({ cestinoGiorni: String(e.target.value) }); carica(); }}>
          {[[7, '7 giorni'], [30, '30 giorni'], [90, '3 mesi'], [365, 'un anno'], [0, 'sempre']].map(([v, t]) =>
            <option key={v} value={v}>{t}</option>)}
        </select>
      </div>
    </div>
  );
}

export default function Catalogo() {
  const { scheda = 'completa' } = useParams();
  const navigate = useNavigate();
  return (
    <div className="st-pagina">
      <div className="m-eyebrow">Libreria · Index</div>
      <div className="st-titolo">Il <em>catalogo</em></div>
      <div className="m-marginalia st-sotto">Dati completi, edizioni riunite, importazioni controllate, e un cestino per i ripensamenti.</div>
      <div className="st-schede">
        {SCHEDE.map(s => (
          <button key={s.k} className={'m-chip' + (scheda === s.k ? ' active' : '')} onClick={() => navigate(`/catalogo/${s.k}`)}>{s.t}</button>
        ))}
      </div>
      {scheda === 'completa' && <Completa/>}
      {scheda === 'importa' && <Importa/>}
      {scheda === 'opere' && <Opere/>}
      {scheda === 'cestino' && <Cestino/>}
    </div>
  );
}
