import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  copies as copiesApi, works as worksApi, vicinato as vicApi, arricchimento as arrApi,
} from '../api/index.js';
import BookCover from './BookCover.jsx';
import { useToast } from './Toast.jsx';

/* ══════════════════════════════════════════════════════════════════════════
   Pezzi della scheda di un libro legati al catalogo:
     Catalogazione  Dewey, soggetti, collana, titolo dell'opera; completa da SBN
     SchedaCopie    una scheda per ogni esemplare fisico
     SchedaEdizioni l'opera e le sue altre edizioni
     SchedaVicinato i vicini di scaffale e il perché
   ══════════════════════════════════════════════════════════════════════════ */

const etichettaStile = { fontFamily: "'Cinzel', serif", textTransform: 'uppercase', letterSpacing: '0.22em', fontSize: 10, color: 'rgba(232,220,192,0.55)', fontWeight: 500 };
const valoreStile = { fontFamily: "'Agmena Pro', Georgia, serif", fontSize: 14, color: 'var(--cine-cream)', marginTop: 4, textShadow: 'var(--cine-text-shadow)' };

/* ── Catalogazione ────────────────────────────────────────────────────── */
export function Catalogazione({ book, onAggiornato }) {
  const toast = useToast();
  const [lavoro, setLavoro] = useState(false);
  const soggetti = Array.isArray(book.subjects) ? book.subjects : [];
  const completa = async () => {
    setLavoro(true);
    try {
      const r = await arrApi.libro(book.id);
      const n = (r.modifiche || []).length;
      toast(n ? `Aggiunti ${n} dati: ${r.modifiche.map(m => m.campo).join(', ')}` : 'Nessun dato nuovo trovato', n ? 'success' : 'info', 5000);
      if (n) onAggiornato?.();
    } catch (e) { toast(e.response?.data?.error || 'Ricerca non riuscita', 'error'); }
    setLavoro(false);
  };
  const vuoto = !book.dewey && !soggetti.length && !book.collana && !book.uniform_title;
  return (
    <div style={{ margin: '20px 0 24px', paddingTop: 18, borderTop: '1px solid rgba(216,180,106,0.18)' }}>
      <div className="st-riga">
        <div style={etichettaStile}>Catalogazione</div>
        <span className="st-spazio"/>
        <button className="m-btn m-btn-ghost m-btn-sm" onClick={completa} disabled={lavoro}>
          {lavoro ? 'Cerco…' : 'Completa da SBN'}
        </button>
      </div>
      {vuoto ? (
        <div className="st-piccolo st-muto" style={{ marginTop: 6, fontStyle: 'italic' }}>
          Né Dewey né soggetti: «Completa da SBN» li cerca nel catalogo delle biblioteche italiane.
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 34, flexWrap: 'wrap', marginTop: 10 }}>
          {book.dewey && (
            <div>
              <div style={etichettaStile}>Dewey</div>
              <div style={valoreStile}><span className="m-mono" style={{ color: 'var(--cine-gold)' }}>{book.dewey}</span>
                {book.dewey_label && <span style={{ fontStyle: 'italic' }}> · {book.dewey_label}</span>}</div>
            </div>
          )}
          {book.collana && (
            <div>
              <div style={etichettaStile}>Collana</div>
              <div style={valoreStile}>{book.collana}</div>
            </div>
          )}
          {book.uniform_title && (
            <div>
              <div style={etichettaStile}>Titolo dell'opera</div>
              <div style={{ ...valoreStile, fontStyle: 'italic' }}>{book.uniform_title}</div>
            </div>
          )}
          {soggetti.length > 0 && (
            <div style={{ flexBasis: '100%' }}>
              <div style={etichettaStile}>Soggetti</div>
              <div style={{ marginTop: 4 }}>{soggetti.map(s => <span key={s} className="st-etichetta oro">{s}</span>)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Copie ────────────────────────────────────────────────────────────── */
const STATI = { presente: 'Presente', mancante: 'Mancante', perso: 'Perso', ceduto: 'Ceduto' };
const CAMPI_COPIA = [
  ['inventory_number', 'Numero d\'inventario'], ['condition', 'Condizioni'], ['binding_condition', 'Legatura'],
  ['spine_condition', 'Dorso'], ['provenance', 'Provenienza'], ['previous_owners', 'Possessori precedenti'],
  ['ex_libris', 'Ex libris'], ['stamps', 'Timbri'], ['manuscript_notes', 'Note manoscritte'],
  ['underlinings', 'Sottolineature'], ['acquisition', 'Acquisizione'], ['supplier', 'Fornitore'],
  ['purchase_date', 'Data d\'acquisto'], ['price', 'Prezzo pagato'], ['market_value', 'Valore di mercato'],
  ['notes', 'Note'],
];

function Copia({ c, onSalvata, onElimina, unica }) {
  const toast = useToast();
  const [aperta, setAperta] = useState(false);
  const [d, setD] = useState(c);
  useEffect(() => setD(c), [c]);
  const salva = async (campi) => {
    try { await copiesApi.update(c.id, campi); onSalvata(); }
    catch (e) { toast(e.response?.data?.error || 'Non salvata', 'error'); setD(c); }
  };
  const colore = { presente: 'var(--cine-gold)', mancante: 'var(--cine-vermilion)', perso: 'var(--cine-vermilion)', ceduto: 'var(--cine-text-mute)' }[c.stato];
  return (
    <div className="st-pannello" style={{ padding: '12px 16px', marginTop: 10 }}>
      <div className="st-riga">
        <span className="m-serif" style={{ color: 'var(--cine-gold-dim)' }}>Copia {c.numero}</span>
        <span className="m-mono st-piccolo" style={{ color: 'var(--cine-cream)' }}>{c.inventory_number}</span>
        <select className="m-input" style={{ padding: '2px 6px', fontSize: 12, color: colore }} value={c.stato}
          onChange={e => salva({ stato: e.target.value })}>
          {Object.entries(STATI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {c.condition && <span className="st-piccolo st-muto" style={{ fontStyle: 'italic' }}>{c.condition}</span>}
        <span className="st-spazio"/>
        <button className="m-btn m-btn-ghost m-btn-sm" onClick={() => setAperta(!aperta)}>{aperta ? 'Chiudi' : 'Scheda'}</button>
      </div>
      {aperta && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10, marginTop: 12 }}>
            {CAMPI_COPIA.map(([k, t]) => (
              <div key={k} className="m-field">
                <label>{t}</label>
                <input className="m-input" style={{ padding: '5px 8px' }} value={d[k] ?? ''}
                  type={k === 'purchase_date' ? 'date' : ['price', 'market_value'].includes(k) ? 'number' : 'text'}
                  onChange={e => setD({ ...d, [k]: e.target.value })}
                  onBlur={e => { if ((c[k] ?? '') !== e.target.value) salva({ [k]: e.target.value || null }); }}/>
              </div>
            ))}
            <label className="st-riga st-piccolo" style={{ gap: 6, alignSelf: 'end' }}>
              <input type="checkbox" checked={!!c.signed} onChange={e => salva({ signed: e.target.checked ? 1 : 0 })}/> Autografata
            </label>
          </div>
          {!unica && (
            <div className="st-riga" style={{ marginTop: 10 }}>
              <span className="st-spazio"/>
              <button className="m-btn m-btn-ghost m-btn-sm" onClick={onElimina}>Elimina questa copia</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function SchedaCopie({ book, onAggiornato }) {
  const toast = useToast();
  const [copie, setCopie] = useState(book.copies || []);
  const carica = useCallback(async () => { setCopie(await copiesApi.list(book.id)); onAggiornato?.(); }, [book.id, onAggiornato]);
  useEffect(() => setCopie(book.copies || []), [book.copies]);
  const aggiungi = async () => { await copiesApi.create({ book_id: book.id }); toast('Copia aggiunta', 'success'); carica(); };
  const elimina = async (c) => {
    if (!window.confirm(`Eliminare la copia ${c.numero} (${c.inventory_number})?`)) return;
    await copiesApi.delete(c.id); carica();
  };
  return (
    <div style={{ paddingTop: 8 }}>
      <div className="st-riga">
        <span className="st-testo st-muto" style={{ fontStyle: 'italic' }}>
          Ogni esemplare ha il suo numero d'inventario, il suo stato e la sua storia.
        </span>
        <span className="st-spazio"/>
        <button className="m-btn m-btn-sm" onClick={aggiungi}>Aggiungi una copia</button>
      </div>
      {!copie.length && <div className="st-muto st-piccolo" style={{ marginTop: 12 }}>Nessuna copia registrata.</div>}
      {copie.map(c => <Copia key={c.id} c={c} unica={copie.length === 1} onSalvata={carica} onElimina={() => elimina(c)}/>)}
    </div>
  );
}

/* ── Opera ed edizioni ────────────────────────────────────────────────── */
const RELAZIONI = {
  originale: 'Originale', traduzione: 'Traduzione', nuova_edizione: 'Nuova edizione',
  edizione_critica: 'Edizione critica', adattamento: 'Adattamento', antologia: 'In antologia',
};

export function SchedaEdizioni({ book, onAggiornato }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [opera, setOpera] = useState(null);
  const [cerca, setCerca] = useState('');
  const [trovate, setTrovate] = useState([]);
  const carica = useCallback(() => {
    if (book.work_id) worksApi.get(book.work_id).then(setOpera).catch(() => setOpera(null));
    else setOpera(null);
  }, [book.work_id]);
  useEffect(() => { carica(); }, [carica]);
  useEffect(() => {
    if (book.work_id || cerca.trim().length < 2) { setTrovate([]); return; }
    const t = setTimeout(() => worksApi.list(cerca).then(setTrovate), 250);
    return () => clearTimeout(t);
  }, [cerca, book.work_id]);

  const crea = async () => {
    await worksApi.create({
      title: book.uniform_title || book.original_title || book.title,
      original_title: book.original_title || book.uniform_title || null,
      original_language: book.original_language || null,
      author: (book.authors || []).find(a => a.role === 'author')?.name || null,
      libri: [{ book_id: book.id, relation: book.original_title && book.original_title !== book.title ? 'traduzione' : 'originale' }],
    });
    toast('Opera creata', 'success'); onAggiornato?.();
  };
  const unisciA = async (w) => { await worksApi.aggiungi(w.id, book.id); toast(`Aggiunto a «${w.title}»`, 'success'); onAggiornato?.(); };
  const relazione = async (r) => { await worksApi.aggiungi(book.work_id, book.id, r); onAggiornato?.(); };
  const stacca = async () => { await worksApi.togli(book.work_id, book.id); toast("Staccato dall'opera"); onAggiornato?.(); };

  if (!book.work_id) {
    return (
      <div style={{ paddingTop: 8 }}>
        <div className="st-testo st-muto" style={{ fontStyle: 'italic' }}>
          Questo libro non è legato a un'opera. Legalo per raccogliere sotto una voce sola l'originale, le traduzioni
          e le altre edizioni che possiedi. Le proposte automatiche sono in Catalogo › Opere ed edizioni.
        </div>
        <div className="st-riga" style={{ marginTop: 14 }}>
          <input className="m-input" style={{ flex: 1 }} placeholder="Cerca un'opera esistente…" value={cerca} onChange={e => setCerca(e.target.value)}/>
          <button className="m-btn m-btn-sm" onClick={crea}>Crea l'opera da questo libro</button>
        </div>
        {trovate.map(w => (
          <div key={w.id} className="vic-voce" onClick={() => unisciA(w)}>
            <span className="vic-voce-tit">{w.title}</span><span className="vic-voce-aut">{w.author} · {w.editions} edizioni</span>
          </div>
        ))}
      </div>
    );
  }
  if (!opera) return <div className="m-spinner"/>;
  const altre = opera.edizioni.filter(e => e.id !== book.id);
  return (
    <div style={{ paddingTop: 8 }}>
      <div style={etichettaStile}>Opera</div>
      <div style={{ ...valoreStile, fontSize: 20 }}>{opera.title}
        {opera.original_title && opera.original_title !== opera.title && <em className="st-muto" style={{ fontSize: 15 }}> · {opera.original_title}</em>}</div>
      <div className="st-riga" style={{ marginTop: 10 }}>
        <span className="st-piccolo st-muto">Questa edizione è</span>
        <select className="m-input" style={{ padding: '2px 6px', fontSize: 12 }} value={book.work_relation || 'originale'}
          onChange={e => relazione(e.target.value)}>
          {Object.entries(RELAZIONI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <span className="st-spazio"/>
        <button className="m-btn m-btn-ghost m-btn-sm" onClick={stacca}>Stacca da quest'opera</button>
      </div>
      <div style={{ ...etichettaStile, marginTop: 22 }}>Altre edizioni · {altre.length}</div>
      {!altre.length && <div className="st-piccolo st-muto" style={{ marginTop: 6 }}>Per ora è l'unica.</div>}
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 10 }}>
        {altre.map(e => (
          <div key={e.id} style={{ width: 130, cursor: 'pointer' }} onClick={() => navigate(`/libro/${e.id}`)}>
            <BookCover book={e} w={70} h={102}/>
            <div className="st-piccolo st-testo" style={{ marginTop: 4 }}>{e.title}</div>
            <div className="st-piccolo st-muto">{[RELAZIONI[e.work_relation], e.publisher, e.year, e.language].filter(Boolean).join(' · ')}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Vicini di scaffale ───────────────────────────────────────────────── */
export function SchedaVicinato({ book }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [d, setD] = useState(null);
  const [posti, setPosti] = useState(null);
  const carica = useCallback(() => vicApi.libro(book.id).then(setD), [book.id]);
  useEffect(() => { carica(); }, [carica]);
  useEffect(() => { if (d && d.fisico && !d.collocato) vicApi.proposta(book.id).then(x => setPosti(x.posti)); }, [d, book.id]);

  if (!d) return <div className="m-spinner"/>;
  if (!d.fisico) return <div className="st-testo st-muto" style={{ paddingTop: 8, fontStyle: 'italic' }}>Gli ebook e i desiderata non stanno sugli scaffali.</div>;

  const metti = async (p) => {
    const motivo = [...new Set([...p.motivi_sinistra, ...p.motivi_destra])].slice(0, 3).join(', ');
    await vicApi.colloca({ book_id: book.id, after_id: p.after_id, motivo: motivo || null, section_id: p.sezione_id });
    toast('Collocato', 'success'); setPosti(null); carica();
  };
  const Vicino = ({ l, lato }) => (
    <div style={{ display: 'grid', gridTemplateColumns: '46px 1fr', gap: 12, marginTop: 12, cursor: 'pointer' }} onClick={() => navigate(`/libro/${l.id}`)}>
      <BookCover book={l} w={46} h={66}/>
      <div>
        <div className="st-piccolo st-muto">{lato}</div>
        <div className="st-testo">{l.title}</div>
        <div className="st-piccolo st-muto" style={{ fontStyle: 'italic' }}>{l.author_names}</div>
        <div>{l.motivi?.map(m => <span key={m} className="st-etichetta">{m}</span>)}</div>
      </div>
    </div>
  );

  if (!d.collocato) {
    return (
      <div style={{ paddingTop: 8 }}>
        <div className="st-testo st-muto" style={{ fontStyle: 'italic' }}>Non ha ancora un posto nella fila. Ecco dove starebbe meglio:</div>
        {!posti ? <div className="m-spinner"/> : posti.map((p, i) => (
          <div key={i} className="vic-posto">
            <div className="st-riga">
              <span className="m-eyebrow">{p.sezione || (i === 0 ? 'Il posto migliore' : `Alternativa ${i}`)}</span>
              <span className="st-spazio"/>
              <button className="m-btn m-btn-gold m-btn-sm" onClick={() => metti(p)}>Mettilo qui</button>
            </div>
            <div className="vic-fra">
              <div>{p.sinistra ? <><div className="st-testo">{p.sinistra.title}</div>{p.motivi_sinistra.map(m => <span key={m} className="st-etichetta">{m}</span>)}</> : <span className="st-muto">inizio</span>}</div>
              <div className="vic-fra-mezzo">↔</div>
              <div>{p.destra ? <><div className="st-testo">{p.destra.title}</div>{p.motivi_destra.map(m => <span key={m} className="st-etichetta">{m}</span>)}</> : <span className="st-muto">fine</span>}</div>
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div style={{ paddingTop: 8 }}>
      <div className="st-riga">
        <div>
          <div style={etichettaStile}>Sezione</div>
          <div style={{ ...valoreStile, fontSize: 18, cursor: 'pointer' }} onClick={() => navigate('/vicinato')}>{d.sezione?.name || '—'}</div>
          <div className="st-piccolo st-muto">posto {d.indice} di {d.totale}{d.vic_pinned ? ' · fissato' : ''}</div>
        </div>
        <span className="st-spazio"/>
        <button className="m-btn m-btn-ghost m-btn-sm" onClick={async () => { await vicApi.aggiornaLibro(book.id, { pinned: !d.vic_pinned }); carica(); }}>
          {d.vic_pinned ? '◆ Sblocca' : '◇ Fissa qui'}
        </button>
      </div>
      {d.vic_reason && <div className="st-piccolo" style={{ marginTop: 8, fontStyle: 'italic' }}>Perché qui: {d.vic_reason}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginTop: 6 }}>
        <div>{d.sinistra.slice().reverse().map((l, i) => <Vicino key={l.id} l={l} lato={i === 0 ? '← subito a sinistra' : '← due posti a sinistra'}/>)}</div>
        <div>{d.destra.map((l, i) => <Vicino key={l.id} l={l} lato={i === 0 ? 'subito a destra →' : 'due posti a destra →'}/>)}</div>
      </div>
    </div>
  );
}
