import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { inventario as invApi } from '../api/index.js';
import { useToast } from '../components/Toast.jsx';

/* ══════════════════════════════════════════════════════════════════════════
   Controllo dell'inventario.

   Si sceglie una zona (uno scaffale fisico, una libreria, una sezione del
   buon vicinato) e si passano i libri uno a uno: col lettore di codici a
   barre sull'ISBN o sull'etichetta d'inventario della copia, scrivendo il
   codice, o spuntandoli dall'elenco. Alla fine: chi manca, chi è fuori posto,
   chi è in disordine rispetto alla fila.
   ══════════════════════════════════════════════════════════════════════════ */

const ESITI = {
  trovato: 'Trovato', fuori_posto: 'Fuori posto', doppio: 'Già letto', sconosciuto: 'Codice sconosciuto',
};
const ZONE = { scaffale: 'Scaffale', libreria: 'Libreria', sezione: 'Sezione del vicinato' };

function quando(s) {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return d.toLocaleString('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/* ── Elenco delle sessioni e apertura ─────────────────────────────────── */
function Sessioni() {
  const navigate = useNavigate();
  const toast = useToast();
  const [zone, setZone] = useState(null);
  const [lista, setLista] = useState(null);
  const [tipo, setTipo] = useState('scaffale');
  const [zona, setZona] = useState('');
  const carica = () => invApi.list().then(setLista);
  useEffect(() => { invApi.zone().then(setZone); carica(); }, []);

  const opzioni = !zone ? [] : tipo === 'scaffale'
    ? zone.scaffali.map(s => ({ id: s.id, nome: `${s.libreria ? s.libreria + ' › ' : ''}${s.name}`, n: s.libri }))
    : tipo === 'libreria' ? zone.librerie.map(l => ({ id: l.id, nome: l.name }))
    : zone.sezioni.map(s => ({ id: s.id, nome: s.name, n: s.libri }));

  const apri = async () => {
    try { const r = await invApi.apri({ scope_type: tipo, scope_id: zona || opzioni[0]?.id }); navigate(`/inventario/${r.id}`); }
    catch (e) { toast(e.response?.data?.error || 'Non aperta', 'error'); }
  };
  const elimina = async (s) => {
    if (!window.confirm(`Eliminare la sessione «${s.name}» e le sue letture?`)) return;
    await invApi.elimina(s.id); carica();
  };

  return (
    <div>
      <div className="st-testo">
        Scegli dove contare. Malachia fissa l'elenco dei libri che dovrebbero esserci, nell'ordine della fila;
        poi passi i libri col lettore (ISBN o etichetta d'inventario) o li spunti a mano. Puoi interrompere e
        riprendere quando vuoi.
      </div>
      <div className="st-pannello st-riga" style={{ marginTop: 14 }}>
        <select className="m-input" value={tipo} onChange={e => { setTipo(e.target.value); setZona(''); }}>
          {Object.entries(ZONE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="m-input" style={{ minWidth: 280 }} value={zona} onChange={e => setZona(e.target.value)}>
          {opzioni.map(o => <option key={o.id} value={o.id}>{o.nome}{o.n != null ? ` (${o.n})` : ''}</option>)}
        </select>
        <span className="st-spazio"/>
        <button className="m-btn m-btn-gold" disabled={!opzioni.length} onClick={apri}>Comincia il controllo</button>
      </div>
      {zone && !zone.scaffali.length && tipo === 'scaffale' && (
        <div className="st-piccolo st-muto" style={{ marginTop: 6 }}>Non ci sono scaffali fisici: puoi contare per sezione del buon vicinato.</div>
      )}

      {lista?.length > 0 && (
        <table className="m-table" style={{ marginTop: 18 }}>
          <thead><tr><th>Sessione</th><th>Zona</th><th>Aperta</th><th>Trovati</th><th>Mancanti</th><th>Fuori posto</th><th></th></tr></thead>
          <tbody>{lista.map(s => (
            <tr key={s.id}>
              <td><span className="st-link" onClick={() => navigate(`/inventario/${s.id}`)}>{s.name}</span>
                {s.status === 'aperta' && <span className="st-etichetta oro" style={{ marginLeft: 6 }}>in corso</span>}</td>
              <td className="st-piccolo st-muto">{ZONE[s.scope_type]} · {s.zona || '—'}</td>
              <td className="st-piccolo">{quando(s.opened_at)}</td>
              <td>{s.conteggi.trovati} / {s.conteggi.attesi}</td>
              <td className={s.conteggi.mancanti ? 'st-rosso' : ''}>{s.conteggi.mancanti}</td>
              <td>{s.conteggi.fuori_posto}</td>
              <td style={{ textAlign: 'right' }}><button className="m-btn m-btn-ghost m-btn-sm" onClick={() => elimina(s)}>Elimina</button></td>
            </tr>))}</tbody>
        </table>
      )}
    </div>
  );
}

/* ── Una sessione ─────────────────────────────────────────────────────── */
function Sessione({ id }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [s, setS] = useState(null);
  const [codice, setCodice] = useState('');
  const [ultimo, setUltimo] = useState(null);
  const [filtro, setFiltro] = useState('tutti');
  const [chiusura, setChiusura] = useState(false);
  const input = useRef(null);

  const carica = useCallback(() => invApi.get(id).then(setS), [id]);
  useEffect(() => { carica(); }, [carica]);
  useEffect(() => { if (s?.status === 'aperta') input.current?.focus(); }, [s?.status]);

  const suono = (ok) => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = ok ? 880 : 220; g.gain.value = 0.06;
      o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + (ok ? 0.08 : 0.25));
    } catch {}
  };
  const leggi = async (dati) => {
    try {
      const r = await invApi.leggi(id, dati);
      setUltimo(r); suono(r.esito === 'trovato');
      carica();
    } catch (e) { toast(e.response?.data?.error || 'Lettura non registrata', 'error'); }
  };
  const invia = (e) => {
    e.preventDefault();
    const c = codice.trim();
    if (!c) return;
    setCodice('');
    leggi({ codice: c });
  };
  const caricaFile = async (f) => {
    const testo = await f.text();
    const codici = testo.split(/[\r\n,;\t]+/).map(x => x.trim()).filter(Boolean);
    const r = await invApi.elenco(id, codici);
    toast(`${r.letti} codici letti: ${Object.entries(r.esiti).map(([k, v]) => `${v} ${ESITI[k]?.toLowerCase() || k}`).join(', ')}`, 'success', 6000);
    carica();
  };
  const chiudi = async (segna) => {
    const r = await invApi.chiudi(id, segna);
    setChiusura(false);
    toast(segna ? `Sessione chiusa: ${r.copie_segnate} copie segnate come mancanti` : 'Sessione chiusa', 'success');
    carica();
  };
  const annulla = async (scanId) => { await invApi.annullaLettura(id, scanId); carica(); };

  if (!s) return <div className="m-spinner"/>;
  const c = s.conteggi;
  const aperta = s.status === 'aperta';
  const fuoriOrdine = s.attesi.filter(a => a.fuori_ordine);
  const anomalie = s.letture.filter(l => l.outcome !== 'trovato');
  const attesi = s.attesi.filter(a => filtro === 'tutti' ? true : filtro === 'mancanti' ? !a.trovato : a.trovato);

  return (
    <div>
      <div className="st-riga">
        <span className="st-link st-piccolo st-muto" onClick={() => navigate('/inventario')}>‹ tutte le sessioni</span>
      </div>
      <div className="st-riga" style={{ marginTop: 8 }}>
        <div>
          <div className="st-testo" style={{ fontSize: 20 }}>{s.name}</div>
          <div className="st-piccolo st-muto">{ZONE[s.scope_type]} · {s.zona} · aperta {quando(s.opened_at)}
            {!aperta && ` · chiusa ${quando(s.closed_at)}`}</div>
        </div>
        <span className="st-spazio"/>
        <a className="m-btn m-btn-ghost m-btn-sm" href={`/api/inventario/${id}/rapporto.csv`}>Rapporto CSV</a>
        {aperta
          ? <button className="m-btn m-btn-gold m-btn-sm" onClick={() => setChiusura(true)}>Chiudi il controllo</button>
          : <button className="m-btn m-btn-sm" onClick={() => invApi.riapri(id).then(carica)}>Riapri</button>}
      </div>

      <div className="st-cifre st-pannello" style={{ marginTop: 14 }}>
        <div><div className="st-num">{c.trovati}<span className="st-muto" style={{ fontSize: 16 }}> / {c.attesi}</span></div><div className="st-num-et">trovati</div></div>
        <div><div className="st-num" style={{ color: c.mancanti ? 'var(--cine-vermilion)' : undefined }}>{c.mancanti}</div><div className="st-num-et">ancora da trovare</div></div>
        <div><div className="st-num">{c.fuori_posto}</div><div className="st-num-et">fuori posto</div></div>
        <div><div className="st-num">{fuoriOrdine.length}</div><div className="st-num-et">fuori ordine</div></div>
        <div><div className="st-num">{c.sconosciuti}</div><div className="st-num-et">sconosciuti</div></div>
      </div>
      <div className="st-barra" style={{ marginTop: 6 }}><span style={{ width: `${(c.trovati / Math.max(1, c.attesi)) * 100}%` }}/></div>

      {aperta && (
        <div className="st-pannello" style={{ marginTop: 14 }}>
          <form onSubmit={invia}>
            <input ref={input} className="m-input inv-lettore" value={codice} onChange={e => setCodice(e.target.value)}
              placeholder="Leggi o scrivi un codice: ISBN o numero d'inventario (es. CP000123)" autoComplete="off"/>
          </form>
          <div className="st-riga st-piccolo st-muto" style={{ marginTop: 6 }}>
            <span>Il lettore di codici a barre funziona come una tastiera: basta che il campo sia attivo.</span>
            <span className="st-spazio"/>
            <label className="st-link">carica un elenco di codici (.txt, .csv)
              <input type="file" accept=".txt,.csv" style={{ display: 'none' }} onChange={e => e.target.files[0] && caricaFile(e.target.files[0])}/></label>
          </div>
          {ultimo && (
            <div className={'inv-esito ' + ultimo.esito}>
              <span className="m-eyebrow">{ESITI[ultimo.esito]}</span>{' '}
              <span className="st-testo">{ultimo.libro?.title || ''}</span>
              {ultimo.dovrebbe_stare && <span className="st-piccolo st-muto"> — secondo il catalogo sta in {ultimo.dovrebbe_stare}</span>}
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', gap: 18, marginTop: 14 }}>
        <div className="st-pannello">
          <div className="st-riga">
            <span className="m-eyebrow m-eyebrow-light">Attesi, nell'ordine della fila</span>
            <span className="st-spazio"/>
            {['tutti', 'mancanti', 'trovati'].map(k => (
              <button key={k} className={'m-chip' + (filtro === k ? ' active' : '')} onClick={() => setFiltro(k)}>{k}</button>
            ))}
          </div>
          <div className="inv-attesi" style={{ marginTop: 8 }}>
            {attesi.map(a => (
              <div key={a.id} className="vic-voce">
                <span className="vic-voce-num">{a.ordine}</span>
                <span className="inv-spunta" title={a.trovato ? 'Trovato' : 'Spunta come trovato'}
                  onClick={() => aperta && !a.trovato && leggi({ book_id: a.id })}>{a.trovato ? '✓' : ''}</span>
                <span style={{ flex: 1 }}>
                  <span className="vic-voce-tit st-link" onClick={() => navigate(`/libro/${a.id}`)}
                    style={{ opacity: a.trovato ? 0.6 : 1 }}>{a.title}</span>{' '}
                  <span className="vic-voce-aut">{a.author_names}</span>
                  {a.fuori_ordine && <span className="st-etichetta" style={{ color: '#d39a3a' }}>fuori ordine</span>}
                </span>
                <span className="m-mono st-piccolo st-muto">{a.inventory_number}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="st-pannello">
          <div className="m-eyebrow m-eyebrow-light">Da guardare</div>
          {!anomalie.length && !fuoriOrdine.length && <div className="st-piccolo st-muto" style={{ marginTop: 8 }}>Niente di strano finora.</div>}
          {fuoriOrdine.length > 0 && (
            <div className="st-piccolo" style={{ marginTop: 8 }}>
              <span className="st-oro">Fuori ordine:</span> letti in un punto diverso da quello della fila —{' '}
              {fuoriOrdine.map(a => a.title).join(' · ')}
            </div>
          )}
          {anomalie.slice().reverse().map(l => (
            <div key={l.id} className={'inv-esito ' + l.outcome}>
              <div className="st-riga">
                <span className="m-eyebrow">{ESITI[l.outcome]}</span>
                <span className="st-spazio"/>
                {aperta && <span className="st-link st-piccolo st-muto" onClick={() => annulla(l.id)}>annulla</span>}
              </div>
              <div className="st-testo st-piccolo">{l.title || <span className="m-mono">{l.code}</span>}</div>
              {l.dovrebbe_stare && <div className="st-piccolo st-muto">secondo il catalogo: {l.dovrebbe_stare}</div>}
            </div>
          ))}
        </div>
      </div>

      {chiusura && (
        <div className="m-overlay" onClick={() => setChiusura(false)}>
          <div className="m-modal" style={{ width: 520, padding: 26 }} onClick={e => e.stopPropagation()}>
            <div className="m-eyebrow">Chiudere il controllo</div>
            <div className="st-testo" style={{ marginTop: 10 }}>
              {c.mancanti
                ? `${c.mancanti} libri attesi non sono stati trovati. Vuoi segnare le loro copie come «mancanti»? Le ritrovi nella scheda di ciascun libro, e puoi rimetterle «presenti» quando ricompaiono.`
                : 'Tutti i libri attesi sono stati trovati.'}
            </div>
            <div className="st-riga" style={{ marginTop: 20 }}>
              <span className="st-spazio"/>
              <button className="m-btn m-btn-ghost" onClick={() => setChiusura(false)}>Continua a contare</button>
              {c.mancanti > 0 && <button className="m-btn" onClick={() => chiudi(false)}>Chiudi senza segnare</button>}
              <button className="m-btn m-btn-gold" onClick={() => chiudi(c.mancanti > 0)}>{c.mancanti ? 'Segna e chiudi' : 'Chiudi'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Inventario() {
  const { id } = useParams();
  return (
    <div className="st-pagina">
      <div className="m-eyebrow">Scaffali · Recognitio</div>
      <div className="st-titolo">Controllo dell'<em>inventario</em></div>
      <div className="m-marginalia st-sotto">Contare i libri ripiano per ripiano, e sapere cosa manca e cosa è finito altrove.</div>
      <div style={{ marginTop: 22 }}>{id ? <Sessione id={id}/> : <Sessioni/>}</div>
    </div>
  );
}
