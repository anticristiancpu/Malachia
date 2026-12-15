import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { vicinato as vicApi, libraries as librariesApi } from '../api/index.js';
import { getPalette } from '../components/BookCover.jsx';
import { useToast } from '../components/Toast.jsx';

/* ══════════════════════════════════════════════════════════════════════════
   Buon vicinato.

   Tutti i libri di carta stanno in un'unica fila, ordinata perché ogni libro
   abbia accanto quelli con cui ha più da dire. La fila si spezza da sola in
   sezioni dove l'affinità cala; le sezioni ricevono un nome che si può
   cambiare (e allora resta). Un libro nuovo si mette fra due vicini senza
   muovere gli altri; il riordino generale si fa solo quando lo si chiede,
   dopo averne visto l'effetto.
   ══════════════════════════════════════════════════════════════════════════ */

const SCHEDE = [
  { k: 'fila', t: 'La fila' },
  { k: 'collocare', t: 'Da collocare' },
  { k: 'piano', t: 'Sugli scaffali' },
  { k: 'diario', t: 'Diario' },
  { k: 'regole', t: 'Regolazioni' },
];

const NOMI_PESI = {
  soggetto: 'Soggetti (SBN)', sogg_parte: 'Parti dei soggetti', esterno: 'Categorie (Google, Open Library)',
  autore: 'Stesso autore', curatore: 'Curatori e traduttori', collana: 'Stessa collana', serie: 'Stessa serie',
  opera: 'Stessa opera', tag: 'Etichette tue', scaffale: 'Scaffali tematici tuoi', nota: 'Etichette delle note',
  lettura: 'Letti negli stessi giorni', epoca: 'Stessa epoca', wikidata: 'Movimenti e influenze (Wikidata)',
  parola: 'Parole del titolo e della trama', dewey: 'Vicinanza Dewey',
};

function data(s) {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* ── Un dorso nella striscia ─────────────────────────────────────────── */
function Dorso({ libro, sel, onClick }) {
  const [fondo, testo] = getPalette(libro);
  const alt = Math.max(120, Math.min(175, 120 + (libro.pages || 250) / 14));
  const larg = Math.max(22, Math.min(46, 16 + (libro.pages || 250) / 22));
  return (
    <div className={'vic-dorso' + (sel ? ' sel' : '')} onClick={onClick}
      title={`${libro.title}${libro.author_names ? ' — ' + libro.author_names : ''}`}
      style={{ background: fondo, color: testo, height: alt, width: larg }}>
      {libro.title}
      {libro.vic_pinned ? <span className="vic-pin">◆</span> : null}
    </div>
  );
}

/* ── Scheda di un libro: vicini e motivi ─────────────────────────────── */
function PannelloLibro({ id, onChiudi, onCambiato }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [d, setD] = useState(null);
  const [motivo, setMotivo] = useState('');
  const carica = useCallback(() => vicApi.libro(id).then(x => { setD(x); setMotivo(x.vic_reason || ''); }), [id]);
  useEffect(() => { carica(); }, [carica]);
  if (!d) return null;

  const fissa = async () => { await vicApi.aggiornaLibro(id, { pinned: !d.vic_pinned }); carica(); onCambiato?.(); };
  const salvaMotivo = async () => { await vicApi.aggiornaLibro(id, { reason: motivo }); toast('Motivo salvato', 'success'); };
  const togli = async () => { await vicApi.togli(id); toast('Tolto dalla fila: è fra i libri da collocare'); onCambiato?.(); onChiudi(); };

  const Vicino = ({ l }) => (
    <div style={{ marginTop: 8 }}>
      <div className="st-testo st-link" onClick={() => navigate(`/libro/${l.id}`)}>{l.title}</div>
      <div className="st-muto st-piccolo" style={{ fontStyle: 'italic' }}>{l.author_names}</div>
      <div>{l.motivi?.length ? l.motivi.map(m => <span key={m} className="st-etichetta">{m}</span>)
        : <span className="st-muto st-piccolo">nessun legame forte</span>}</div>
    </div>
  );

  return (
    <div className="m-overlay" onClick={onChiudi}>
      <div className="m-modal" style={{ width: 720, padding: 26 }} onClick={e => e.stopPropagation()}>
        <div className="m-eyebrow">{d.sezione ? `Sezione · ${d.sezione.name}` : 'Fuori dalle sezioni'}
          {d.indice ? ` · ${d.indice} di ${d.totale}` : ''}</div>
        <div className="st-riga" style={{ marginTop: 14, alignItems: 'flex-start' }}>
          <div style={{ flex: 1 }}>
            <div className="m-eyebrow">A sinistra</div>
            {(d.sinistra || []).slice().reverse().map(l => <Vicino key={l.id} l={l}/>)}
            {!d.sinistra?.length && <div className="st-muto st-piccolo" style={{ marginTop: 8 }}>inizio della fila</div>}
          </div>
          <div style={{ flex: 1 }}>
            <div className="m-eyebrow">A destra</div>
            {(d.destra || []).map(l => <Vicino key={l.id} l={l}/>)}
            {!d.destra?.length && <div className="st-muto st-piccolo" style={{ marginTop: 8 }}>fine della fila</div>}
          </div>
        </div>

        <div className="m-field" style={{ marginTop: 18 }}>
          <label>Perché sta qui (nota tua)</label>
          <div className="st-riga">
            <input className="m-input" style={{ flex: 1 }} value={motivo} onChange={e => setMotivo(e.target.value)}
              placeholder="es. accanto a Saxl perché…"/>
            <button className="m-btn m-btn-sm" onClick={salvaMotivo}>Salva</button>
          </div>
        </div>

        {d.storia?.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <div className="m-eyebrow">Spostamenti</div>
            {d.storia.map(s => (
              <div key={s.id} className="st-piccolo st-muto" style={{ marginTop: 4 }}>
                {data(s.at)} · {s.a_nome ? `in «${s.a_nome}»` : 'fuori sezione'}
                {s.sinistra_titolo ? ` dopo «${s.sinistra_titolo}»` : ''} · <em>{s.reason || s.origin}</em>
              </div>
            ))}
          </div>
        )}

        <div className="st-riga" style={{ marginTop: 22 }}>
          <button className="m-btn m-btn-sm" onClick={fissa}>
            {d.vic_pinned ? '◆ Fissato: sblocca' : '◇ Fissa qui'}
          </button>
          <span className="st-muto st-piccolo">{d.vic_pinned ? 'Il riordino generale non lo staccherà dai suoi vicini.' : ''}</span>
          <span className="st-spazio"/>
          <button className="m-btn m-btn-ghost m-btn-sm" onClick={togli}>Togli dalla fila</button>
          <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => navigate(`/libro/${id}`)}>Apri la scheda</button>
          <button className="m-btn m-btn-gold m-btn-sm" onClick={onChiudi}>Chiudi</button>
        </div>
      </div>
    </div>
  );
}

/* ── Intestazione di sezione, con rinomina ────────────────────────────── */
function CapoSezione({ s, n, onCambiato }) {
  const [edit, setEdit] = useState(false);
  const [nome, setNome] = useState(s.name);
  const salva = async () => {
    setEdit(false);
    if (nome.trim() && nome !== s.name) { await vicApi.sezione(s.id, { name: nome.trim() }); onCambiato(); }
  };
  const blocca = async () => { await vicApi.sezione(s.id, { name_locked: !s.name_locked }); onCambiato(); };
  return (
    <div className="vic-capo">
      <span className="vic-capo-num">{String(n).padStart(2, '0')}</span>
      <span className="vic-capo-nome">
        {edit
          ? <input autoFocus value={nome} onChange={e => setNome(e.target.value)} onBlur={salva}
              onKeyDown={e => { if (e.key === 'Enter') salva(); if (e.key === 'Escape') setEdit(false); }}/>
          : <span className="st-link" title="Rinomina" onClick={() => { setNome(s.name); setEdit(true); }}>{s.name}</span>}
      </span>
      <span className="st-link st-piccolo" title={s.name_locked ? 'Nome tuo: il riordino lo conserva. Clic per sbloccare.' : 'Nome automatico: clic per tenerlo'}
        onClick={blocca} style={{ color: s.name_locked ? 'var(--cine-gold)' : 'var(--cine-text-mute)' }}>
        {s.name_locked ? '🔒' : '🔓'}
      </span>
      <span className="st-spazio"/>
      <span className="m-eyebrow">{s.libri.length} libri</span>
    </div>
  );
}

/* ── Anteprima del riordino ──────────────────────────────────────────── */
function Riordino({ misure, onChiudi, onFatto }) {
  const toast = useToast();
  const [min, setMin] = useState(misure?.min || 12);
  const [max, setMax] = useState(misure?.max || 60);
  const [p, setP] = useState(null);
  const [lavoro, setLavoro] = useState(false);
  const calcola = async () => {
    setLavoro(true);
    try { setP(await vicApi.calcola({ min, max })); }
    catch (e) { toast(e.response?.data?.error || 'Calcolo non riuscito', 'error'); }
    setLavoro(false);
  };
  useEffect(() => { calcola(); }, []); // eslint-disable-line
  const applica = async () => {
    setLavoro(true);
    try {
      const r = await vicApi.applica(p.token);
      toast(`Fila riordinata: ${r.sezioni} sezioni, ${r.cambiano_sezione} libri cambiano sezione`, 'success', 5000);
      onFatto();
    } catch (e) { toast(e.response?.data?.error || 'Non riuscito', 'error'); setLavoro(false); }
  };
  const d = p?.differenze;
  return (
    <div className="m-overlay" onClick={onChiudi}>
      <div className="m-modal" style={{ width: 860, padding: 26 }} onClick={e => e.stopPropagation()}>
        <div className="m-eyebrow">Riordino generale · anteprima</div>
        <div className="st-testo" style={{ marginTop: 8 }}>
          Malachia ricalcola la fila da capo, tenendo uniti i libri fissati e conservando i nomi delle sezioni
          che hai scelto tu. Finché non applichi, non cambia niente.
        </div>
        <div className="st-riga" style={{ marginTop: 14 }}>
          <div className="m-field"><label>Sezione: almeno</label>
            <input className="m-input" type="number" style={{ width: 90 }} value={min} onChange={e => setMin(+e.target.value)}/></div>
          <div className="m-field"><label>al massimo</label>
            <input className="m-input" type="number" style={{ width: 90 }} value={max} onChange={e => setMax(+e.target.value)}/></div>
          <button className="m-btn m-btn-sm" style={{ alignSelf: 'flex-end' }} onClick={calcola} disabled={lavoro}>Ricalcola</button>
        </div>
        {lavoro && !p && <div style={{ padding: 30, textAlign: 'center' }}><div className="m-spinner"/></div>}
        {p && (
          <>
            <div className="st-cifre" style={{ marginTop: 18 }}>
              <div><div className="st-num">{p.libri}</div><div className="st-num-et">libri</div></div>
              <div><div className="st-num">{d.sezioni_dopo}</div><div className="st-num-et">sezioni (prima {d.sezioni_prima})</div></div>
              <div><div className="st-num">{d.cambiano_sezione}</div><div className="st-num-et">cambiano sezione</div></div>
              <div><div className="st-num">{d.cambiano_vicino}</div><div className="st-num-et">cambiano vicino</div></div>
              <div><div className="st-num">{d.nuovi}</div><div className="st-num-et">entrano ora</div></div>
            </div>
            <div style={{ marginTop: 18, maxHeight: '44vh', overflowY: 'auto' }}>
              <table className="m-table">
                <thead><tr><th>#</th><th>Sezione</th><th>Libri</th><th>Comincia con</th></tr></thead>
                <tbody>{p.sezioni.map((s, i) => (
                  <tr key={i}>
                    <td className="m-mono st-piccolo">{i + 1}</td>
                    <td>{s.nome}{s.nome_bloccato ? ' 🔒' : ''}
                      {s.nome_precedente && s.nome_precedente !== s.nome &&
                        <div className="st-muto st-piccolo">era «{s.nome_precedente}»</div>}</td>
                    <td>{s.quanti}</td>
                    <td className="st-piccolo st-muto">{s.primi.join(' · ')}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </>
        )}
        <div className="st-riga" style={{ marginTop: 18 }}>
          {p && <span className="st-muto st-piccolo">calcolato in {(p.millisecondi / 1000).toFixed(1)} s</span>}
          <span className="st-spazio"/>
          <button className="m-btn m-btn-ghost" onClick={onChiudi}>Lascia com'è</button>
          <button className="m-btn m-btn-gold" onClick={applica} disabled={!p || lavoro}>Applica il riordino</button>
        </div>
      </div>
    </div>
  );
}

/* ── Libri da collocare, con proposte ─────────────────────────────────── */
function DaCollocare({ libri, onCambiato, onApri }) {
  const toast = useToast();
  const [aperto, setAperto] = useState(null);
  const [posti, setPosti] = useState(null);
  const proponi = async (id) => {
    if (aperto === id) { setAperto(null); return; }
    setAperto(id); setPosti(null);
    setPosti((await vicApi.proposta(id)).posti);
  };
  const metti = async (id, p) => {
    const motivo = [...new Set([...p.motivi_sinistra, ...p.motivi_destra])].slice(0, 3).join(', ');
    await vicApi.colloca({ book_id: id, after_id: p.after_id, motivo: motivo || null, section_id: p.sezione_id });
    toast('Collocato', 'success'); setAperto(null); onCambiato();
  };
  const tutti = async () => {
    const r = await vicApi.collocaTutti();
    toast(`${r.collocati} libri messi nel posto migliore`, 'success'); onCambiato();
  };
  if (!libri.length) return <div className="st-pannello st-testo st-muto">Ogni libro di carta ha il suo posto nella fila.</div>;
  return (
    <div>
      <div className="st-riga" style={{ marginBottom: 12 }}>
        <span className="st-testo">{libri.length} libri aspettano un posto. Per ciascuno Malachia cerca i due vicini fra cui starebbe meglio.</span>
        <span className="st-spazio"/>
        <button className="m-btn m-btn-sm" onClick={tutti}>Mettili tutti al posto migliore</button>
      </div>
      {libri.map(l => (
        <div key={l.id} className="st-pannello" style={{ padding: '10px 14px' }}>
          <div className="st-riga">
            <span className="st-testo st-link" onClick={() => onApri(l.id)}>{l.title}</span>
            <span className="st-muto st-piccolo" style={{ fontStyle: 'italic' }}>{l.author_names}</span>
            <span className="st-spazio"/>
            <button className="m-btn m-btn-sm" onClick={() => proponi(l.id)}>{aperto === l.id ? 'Chiudi' : 'Dove lo metto?'}</button>
          </div>
          {aperto === l.id && (posti ? posti.map((p, i) => (
            <div key={i} className="vic-posto">
              <div className="st-riga">
                <span className="m-eyebrow">{i === 0 ? 'Il posto migliore' : `Alternativa ${i}`}{p.sezione ? ` · ${p.sezione}` : ''}</span>
                <span className="st-spazio"/>
                <button className="m-btn m-btn-gold m-btn-sm" onClick={() => metti(l.id, p)}>Mettilo qui</button>
              </div>
              <div className="vic-fra">
                <div>{p.sinistra ? <><div className="st-testo">{p.sinistra.title}</div>
                  {p.motivi_sinistra.map(m => <span key={m} className="st-etichetta">{m}</span>)}</> : <span className="st-muto">inizio della fila</span>}</div>
                <div className="vic-fra-mezzo">↔</div>
                <div>{p.destra ? <><div className="st-testo">{p.destra.title}</div>
                  {p.motivi_destra.map(m => <span key={m} className="st-etichetta">{m}</span>)}</> : <span className="st-muto">fine della fila</span>}</div>
              </div>
            </div>
          )) : <div style={{ padding: 14 }}><div className="m-spinner"/></div>)}
        </div>
      ))}
    </div>
  );
}

/* ── Piano: la fila versata negli scaffali fisici ─────────────────────── */
function Piano() {
  const toast = useToast();
  const [librerie, setLibrerie] = useState([]);
  const [lib, setLib] = useState('tutte');
  const [p, setP] = useState(null);
  const carica = useCallback(() => { setP(null); vicApi.piano(lib).then(setP); }, [lib]);
  useEffect(() => { librariesApi.list().then(setLibrerie).catch(() => {}); }, []);
  useEffect(() => { carica(); }, [carica]);
  const larghezza = async (r, v) => { await vicApi.ripiano({ shelf_id: r.shelf_id, section_id: r.section_id, width_cm: v }); carica(); };
  const applica = async () => {
    if (!window.confirm('I libri di carta di questi scaffali verranno rimessi nei ripiani secondo la fila. Ebook e opere restano dove sono. Prima viene fatta una copia del database. Procedo?')) return;
    try {
      const r = await vicApi.applicaPiano(lib);
      toast(`Scaffali aggiornati: ${r.ripiani} ripiani${r.fuori ? `, ${r.fuori} libri senza spazio` : ''}`, 'success', 5000);
      carica();
    } catch (e) { toast(e.response?.data?.error || 'Non riuscito', 'error'); }
  };
  const perScaffale = [];
  for (const r of p?.ripiani || []) {
    let g = perScaffale.find(x => x.id === r.shelf_id);
    if (!g) perScaffale.push(g = { id: r.shelf_id, nome: r.scaffale, ripiani: [] });
    g.ripiani.push(r);
  }
  return (
    <div>
      <div className="st-testo">
        La fila viene versata nei ripiani degli scaffali <em>fisici</em>, nel loro ordine, finché c'è spazio.
        Lo spessore dei libri è stimato dalle pagine: correggi la larghezza utile dei ripiani se serve.
      </div>
      <div className="st-riga" style={{ marginTop: 12 }}>
        <select className="m-input" value={lib} onChange={e => setLib(e.target.value)}>
          <option value="tutte">Tutte le librerie, una dopo l'altra</option>
          {librerie.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <span className="st-spazio"/>
        {p && <span className="st-muto st-piccolo">servono ~{p.necessario_cm} cm, ci sono {Math.round(p.capienza_cm)} cm</span>}
        <button className="m-btn m-btn-gold m-btn-sm" disabled={!p?.ripiani.length} onClick={applica}>Riordina gli scaffali così</button>
      </div>
      {!p ? <div style={{ padding: 30 }}><div className="m-spinner"/></div>
        : !p.ripiani.length ? <div className="st-pannello st-testo st-muto" style={{ marginTop: 14 }}>
            Nessuno scaffale fisico qui. Crealo in Scaffali scegliendo il tipo «fisico» e aggiungi i ripiani.</div>
        : perScaffale.map(s => (
          <div key={s.id} className="pia-scaffale st-pannello">
            <div className="m-eyebrow m-eyebrow-light">{s.nome}</div>
            {s.ripiani.map((r, i) => (
              <div key={i} className="pia-ripiano">
                <div>
                  <div className="st-testo">{r.nome}</div>
                  <div className="st-muto st-piccolo">{r.libri.length} libri</div>
                </div>
                <div>
                  <div className="pia-legno" title={r.libri.map(l => l.title).join('\n')}>
                    {r.libri.map(l => {
                      const [c] = getPalette(l);
                      return <span key={l.id} style={{ width: `${(l.spessore / r.larghezza) * 100}%`, background: c }}/>;
                    })}
                  </div>
                  <div className="st-muto st-piccolo" style={{ marginTop: 3 }}>
                    {r.sezioni.length ? r.sezioni.join(' · ') : 'vuoto'}
                  </div>
                </div>
                <div className="st-riga" style={{ gap: 4 }}>
                  <input className="m-input" type="number" defaultValue={r.larghezza} style={{ width: 58, padding: '3px 6px' }}
                    onBlur={e => { if (+e.target.value !== r.larghezza) larghezza(r, +e.target.value); }}/>
                  <span className="st-muto st-piccolo">cm</span>
                </div>
              </div>
            ))}
          </div>
        ))}
      {p?.fuori?.length > 0 && (
        <div className="st-pannello" style={{ marginTop: 14 }}>
          <div className="m-eyebrow st-rosso">Senza spazio · {p.fuori.length}</div>
          <div className="st-piccolo st-muto" style={{ marginTop: 6 }}>{p.fuori.slice(0, 40).map(l => l.title).join(' · ')}{p.fuori.length > 40 ? ' …' : ''}</div>
        </div>
      )}
    </div>
  );
}

/* ── Diario degli spostamenti ─────────────────────────────────────────── */
function Diario({ onApri }) {
  const [righe, setRighe] = useState(null);
  useEffect(() => { vicApi.spostamenti(300).then(setRighe); }, []);
  if (!righe) return <div className="m-spinner"/>;
  if (!righe.length) return <div className="st-pannello st-testo st-muto">Nessuno spostamento ancora.</div>;
  const ORIGINI = { manuale: 'a mano', proposta: 'su proposta', riordino: 'riordino generale' };
  return (
    <table className="m-table">
      <thead><tr><th>Quando</th><th>Libro</th><th>Da</th><th>A</th><th>Come</th></tr></thead>
      <tbody>{righe.map(r => (
        <tr key={r.id}>
          <td className="st-piccolo">{data(r.at)}</td>
          <td><span className="st-link" onClick={() => onApri(r.book_id)}>{r.title}</span></td>
          <td className="st-piccolo st-muto">{r.da_nome || '—'}</td>
          <td className="st-piccolo">{r.a_nome || '—'}</td>
          <td className="st-piccolo st-muto">{ORIGINI[r.origin] || r.origin}{r.reason && r.origin !== 'riordino' ? ` · ${r.reason}` : ''}</td>
        </tr>))}</tbody>
    </table>
  );
}

/* ── Regolazioni: pesi e Wikidata ─────────────────────────────────────── */
function Regole() {
  const toast = useToast();
  const [pesi, setPesi] = useState(null);
  const [pred, setPred] = useState({});
  const [wd, setWd] = useState(null);
  const timer = useRef(null);
  const caricaWd = useCallback(() => vicApi.wikidata().then(x => {
    setWd(x);
    clearTimeout(timer.current);
    if (x.giro?.in_corso) timer.current = setTimeout(caricaWd, 2500);
  }), []);
  useEffect(() => {
    vicApi.pesi().then(x => { setPesi(x.pesi); setPred(x.predefiniti); });
    caricaWd();
    return () => clearTimeout(timer.current);
  }, [caricaWd]);
  const salva = async () => { const r = await vicApi.salvaPesi(pesi); setPesi(r.pesi); toast('Pesi salvati: valgono dal prossimo riordino', 'success'); };
  if (!pesi) return <div className="m-spinner"/>;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.3fr) minmax(0,1fr)', gap: 18 }}>
      <div className="st-pannello">
        <div className="m-eyebrow m-eyebrow-light">Quanto conta ciascun legame</div>
        <div className="st-piccolo st-muto" style={{ margin: '6px 0 12px' }}>
          Due libri sono vicini quando condividono tratti rari. Qui decidi quanto pesa ciascun tipo di tratto.
        </div>
        {Object.keys(pred).map(k => (
          <div key={k} className="st-riga" style={{ padding: '4px 0' }}>
            <span className="st-testo" style={{ width: 240 }}>{NOMI_PESI[k] || k}</span>
            <input type="range" min="0" max="6" step="0.5" value={pesi[k]} style={{ flex: 1 }}
              onChange={e => setPesi({ ...pesi, [k]: +e.target.value })}/>
            <span className="m-mono st-piccolo" style={{ width: 34, textAlign: 'right' }}>{pesi[k]}</span>
          </div>
        ))}
        <div className="st-riga" style={{ marginTop: 12 }}>
          <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => setPesi({ ...pred })}>Valori iniziali</button>
          <span className="st-spazio"/>
          <button className="m-btn m-btn-gold m-btn-sm" onClick={salva}>Salva</button>
        </div>
      </div>
      <div className="st-pannello">
        <div className="m-eyebrow m-eyebrow-light">Autori su Wikidata</div>
        <div className="st-piccolo st-muto" style={{ margin: '6px 0 12px' }}>
          Per ogni autore si cercano movimento, ambito, maestri e influenze: due autori dello stesso
          movimento diventano vicini anche se non condividono soggetti.
        </div>
        {wd && (
          <>
            <div className="st-cifre">
              <div><div className="st-num">{wd.trovati || 0}</div><div className="st-num-et">trovati</div></div>
              <div><div className="st-num">{(wd.totali || 0) - (wd.cercati || 0)}</div><div className="st-num-et">da cercare</div></div>
            </div>
            {wd.giro?.in_corso && (
              <div style={{ marginTop: 12 }}>
                <div className="st-barra"><span style={{ width: `${(wd.giro.fatti / Math.max(1, wd.giro.totale)) * 100}%` }}/></div>
                <div className="st-piccolo st-muto" style={{ marginTop: 4 }}>{wd.giro.fatti} di {wd.giro.totale} · {wd.giro.corrente}</div>
              </div>
            )}
            <div className="st-riga" style={{ marginTop: 14 }}>
              {wd.giro?.in_corso
                ? <button className="m-btn m-btn-sm" onClick={() => vicApi.wikidataFerma().then(caricaWd)}>Ferma</button>
                : <>
                    <button className="m-btn m-btn-gold m-btn-sm" onClick={() => vicApi.wikidataAvvia().then(caricaWd)}>Cerca i nuovi</button>
                    <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => vicApi.wikidataAvvia({ riprova: true }).then(caricaWd)}>Rifai tutti</button>
                  </>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════ */
export default function Vicinato() {
  const [params, setParams] = useSearchParams();
  const scheda = params.get('s') || 'fila';
  const [d, setD] = useState(null);
  const [vista, setVista] = useState(() => localStorage.getItem('vicinatoVista') || 'dorsi');
  const [aperto, setAperto] = useState(null);
  const [riordino, setRiordino] = useState(false);
  const [filtro, setFiltro] = useState('');

  const carica = useCallback(() => vicApi.get().then(setD), []);
  useEffect(() => { carica(); }, [carica]);
  useEffect(() => { localStorage.setItem('vicinatoVista', vista); }, [vista]);

  const nLibri = d ? d.sezioni.reduce((s, x) => s + x.libri.length, 0) + d.senza_sezione.length : 0;
  const f = filtro.trim().toLowerCase();
  const sezioni = d ? d.sezioni.map((s, i) => ({ ...s, n: i + 1 })).filter(s => !f
    || s.name.toLowerCase().includes(f)
    || s.libri.some(l => (l.title + ' ' + (l.author_names || '')).toLowerCase().includes(f))) : [];
  let progressivo = 0;
  const inizio = new Map();
  for (const s of d?.sezioni || []) { inizio.set(s.id, progressivo); progressivo += s.libri.length; }

  return (
    <div className="st-pagina">
      <div className="m-eyebrow">Scaffali · Mnemosyne</div>
      <div className="st-titolo">Il buon <em>vicinato</em></div>
      <div className="m-marginalia st-sotto">
        Come nella biblioteca di Warburg: il libro che serve è spesso quello accanto al libro cercato.
        Una fila sola, ordinata per affinità; le sezioni nascono dove i legami si allentano.
      </div>

      {d && (
        <div className="st-riga" style={{ marginTop: 18 }}>
          <div className="st-cifre" style={{ flex: 1, maxWidth: 520 }}>
            <div><div className="st-num">{nLibri}</div><div className="st-num-et">nella fila</div></div>
            <div><div className="st-num">{d.sezioni.length}</div><div className="st-num-et">sezioni</div></div>
            <div><div className="st-num" style={{ color: d.da_collocare.length ? 'var(--cine-vermilion)' : undefined }}>{d.da_collocare.length}</div><div className="st-num-et">da collocare</div></div>
          </div>
          <span className="st-spazio"/>
          <div style={{ textAlign: 'right' }}>
            <button className="m-btn m-btn-gold" onClick={() => setRiordino(true)}>Riordino generale…</button>
            <div className="st-muto st-piccolo" style={{ marginTop: 4 }}>
              {d.ultimo_riordino ? `ultimo: ${data(d.ultimo_riordino)}` : 'mai fatto'}
            </div>
          </div>
        </div>
      )}

      <div className="st-schede">
        {SCHEDE.map(s => (
          <button key={s.k} className={'m-chip' + (scheda === s.k ? ' active' : '')}
            onClick={() => setParams(s.k === 'fila' ? {} : { s: s.k })}>
            {s.t}{s.k === 'collocare' && d?.da_collocare.length ? ` · ${d.da_collocare.length}` : ''}
          </button>
        ))}
      </div>

      {!d ? <div style={{ padding: 40, textAlign: 'center' }}><div className="m-spinner"/></div> : (
        <>
          {scheda === 'fila' && (
            !d.sezioni.length && !d.senza_sezione.length ? (
              <div className="st-pannello st-testo">
                La fila non c'è ancora. Il primo <strong>riordino generale</strong> mette in fila tutti i libri di carta
                e crea le sezioni. Conviene prima completare i dati mancanti (soggetti, Dewey, collane) dal
                <a className="st-oro" href="/catalogo/completa"> Catalogo</a>: più dati, vicini migliori.
              </div>
            ) : (
              <>
                <div className="st-riga">
                  <input className="m-input" style={{ width: 300 }} placeholder="Cerca un libro o una sezione…"
                    value={filtro} onChange={e => setFiltro(e.target.value)}/>
                  <span className="st-spazio"/>
                  <button className={'m-chip' + (vista === 'dorsi' ? ' active' : '')} onClick={() => setVista('dorsi')}>Dorsi</button>
                  <button className={'m-chip' + (vista === 'elenco' ? ' active' : '')} onClick={() => setVista('elenco')}>Elenco</button>
                </div>
                {sezioni.map(s => (
                  <div key={s.id} className="vic-sezione">
                    <CapoSezione s={s} n={s.n} onCambiato={carica}/>
                    {s.terms?.length > 0 && (
                      <div style={{ marginTop: 6 }}>{s.terms.map(t => <span key={t} className="st-etichetta oro">{t}</span>)}</div>
                    )}
                    {vista === 'dorsi' ? (
                      <div className="vic-striscia">
                        {s.libri.map(l => <Dorso key={l.id} libro={l} sel={f && (l.title + ' ' + (l.author_names || '')).toLowerCase().includes(f)}
                          onClick={() => setAperto(l.id)}/>)}
                      </div>
                    ) : (
                      <div className="vic-elenco">
                        {s.libri.map((l, i) => (
                          <div key={l.id} className="vic-voce" onClick={() => setAperto(l.id)}>
                            <span className="vic-voce-num">{inizio.get(s.id) + i + 1}</span>
                            <span>
                              <span className="vic-voce-tit">{l.vic_pinned ? '◆ ' : ''}{l.title}</span>{' '}
                              <span className="vic-voce-aut">{l.author_names}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {d.senza_sezione.length > 0 && (
                  <div className="vic-sezione">
                    <div className="vic-capo"><span className="vic-capo-nome st-muto">In fila, fuori dalle sezioni</span></div>
                    <div className="vic-striscia">{d.senza_sezione.map(l => <Dorso key={l.id} libro={l} onClick={() => setAperto(l.id)}/>)}</div>
                  </div>
                )}
              </>
            )
          )}
          {scheda === 'collocare' && <DaCollocare libri={d.da_collocare} onCambiato={carica} onApri={setAperto}/>}
          {scheda === 'piano' && <Piano/>}
          {scheda === 'diario' && <Diario onApri={setAperto}/>}
          {scheda === 'regole' && <Regole/>}
        </>
      )}

      {aperto && <PannelloLibro id={aperto} onChiudi={() => setAperto(null)} onCambiato={carica}/>}
      {riordino && <Riordino misure={d?.misure} onChiudi={() => setRiordino(false)} onFatto={() => { setRiordino(false); carica(); }}/>}
    </div>
  );
}
