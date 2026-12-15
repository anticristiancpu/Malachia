import axios from 'axios';

const api = axios.create({ baseURL: '/api' });

export const books = {
  list:    (params) => api.get('/books', { params }).then(r => r.data),
  get:     (id)    => api.get(`/books/${id}`).then(r => r.data),
  create:  (data)  => api.post('/books', data).then(r => r.data),
  update:  (id, data) => api.patch(`/books/${id}`, data).then(r => r.data),
  delete:  (id)    => api.delete(`/books/${id}`).then(r => r.data),
  setPage: (id, page) => api.post(`/books/${id}/page`, { page }).then(r => r.data),
  addReading: (id, data) => api.post(`/books/${id}/reading`, data).then(r => r.data),
  uploadCover: (id, file) => {
    const fd = new FormData(); fd.append('cover', file);
    return api.post(`/books/${id}/cover`, fd).then(r => r.data);
  },
  shelves: (id) => api.get(`/books/${id}/shelves`).then(r => r.data),
  downloadMissingCovers: () => api.post('/books/covers/download-missing').then(r => r.data),
};

export const authors = {
  list:   (params) => api.get('/authors', { params }).then(r => r.data),
  get:    (id)    => api.get(`/authors/${id}`).then(r => r.data),
  create: (data)  => api.post('/authors', data).then(r => r.data),
  update: (id, data) => api.patch(`/authors/${id}`, data).then(r => r.data),
  delete: (id)    => api.delete(`/authors/${id}`).then(r => r.data),
  merge:  (keep_id, merge_id) => api.post('/authors/merge', { keep_id, merge_id }).then(r => r.data),
  fuzzy:  (name)  => api.get('/authors/search/fuzzy', { params: { name } }).then(r => r.data),
  wikipedia: (id) => api.get(`/authors/${id}/wikipedia`).then(r => r.data),
  orphansCount: () => api.get('/authors/orphans').then(r => r.data),
  cleanOrphans: () => api.delete('/authors/orphans').then(r => r.data),
};

export const notes = {
  list:   (params) => api.get('/notes', { params }).then(r => r.data),
  get:    (id)    => api.get(`/notes/${id}`).then(r => r.data),
  create: (data)  => api.post('/notes', data).then(r => r.data),
  update: (id, data) => api.patch(`/notes/${id}`, data).then(r => r.data),
  delete: (id)    => api.delete(`/notes/${id}`).then(r => r.data),
  allTags: ()     => api.get('/notes/tags/all').then(r => r.data),
};

export const loans = {
  list:   (params) => api.get('/loans', { params }).then(r => r.data),
  create: (data)  => api.post('/loans', data).then(r => r.data),
  return: (id, date) => api.patch(`/loans/${id}/return`, { date }).then(r => r.data),
  overdue: () => api.get('/loans/overdue').then(r => r.data),
};

export const shelves = {
  list:      ()        => api.get('/shelves').then(r => r.data),
  get:       (id)      => api.get(`/shelves/${id}`).then(r => r.data),
  create:    (data)    => api.post('/shelves', data).then(r => r.data),
  update:    (id, data)=> api.patch(`/shelves/${id}`, data).then(r => r.data),
  delete:    (id)      => api.delete(`/shelves/${id}`).then(r => r.data),
  // opzioni: { section_id, after_book_id } — senza after_book_id va in coda
  addBook:   (id, book_id, opzioni = {}) =>
    api.post(`/shelves/${id}/books`, { book_id, ...opzioni }).then(r => r.data),
  removeBook:(id, bookId)  => api.delete(`/shelves/${id}/books/${bookId}`).then(r => r.data),
  // riordino dentro lo scaffale: after_book_id null = in testa
  // sposta un libro nella fila: { after: { tipo, id } | null } oppure { section_id }
  moveBook:  (id, bookId, corpo = {}) =>
    api.patch(`/shelves/${id}/books/${bookId}`, corpo).then(r => r.data),
  // sposta ('move') o copia ('copy') su un altro scaffale
  transfer:  (id, bookId, target_shelf_id, mode = 'move', section_id = null) =>
    api.post(`/shelves/${id}/books/${bookId}/transfer`,
      section_id ? { target_shelf_id, mode, section_id } : { target_shelf_id, mode }).then(r => r.data),
  ofBook:    (bookId) => api.get(`/shelves/of-book/${bookId}`).then(r => r.data),
  // sezioni dentro uno scaffale
  addSection:    (id, name)          => api.post(`/shelves/${id}/sections`, { name }).then(r => r.data),
  updateSection: (id, sid, data)     => api.patch(`/shelves/${id}/sections/${sid}`, data).then(r => r.data),
  deleteSection: (id, sid)           => api.delete(`/shelves/${id}/sections/${sid}`).then(r => r.data),
  uploadImage: (id, file) => {
    const fd = new FormData(); fd.append('image', file);
    return api.post(`/shelves/${id}/image`, fd).then(r => r.data);
  },
  deleteImage: (id) => api.delete(`/shelves/${id}/image`).then(r => r.data),
  // ebook di tipo ebook che non stanno su nessuno scaffale
  ebookSenzaScaffale: () => api.get('/shelves/ebook-senza-scaffale').then(r => r.data),
  // ogni scaffale con le prime copertine, per la pagina generale
  panoramica: (per = 40) => api.get('/shelves/panoramica', { params: { per } }).then(r => r.data),
  // sposta uno scaffale: after_shelf_id null lo porta in testa
  moveShelf: (id, { after_shelf_id = null, library_id } = {}) =>
    api.patch(`/shelves/${id}/posizione`,
      library_id !== undefined ? { after_shelf_id, library_id } : { after_shelf_id }).then(r => r.data),
  // l'etichetta dei record senza sezione: si rinomina e si sposta come le altre
  updateBase: (id, dati) => api.patch(`/shelves/${id}/base`, dati).then(r => r.data),
  // toglie i nuovi arrivi; i volumi che c'erano vanno in section_id (o nella prima sezione)
  deleteBase: (id, section_id) =>
    api.delete(`/shelves/${id}/base`, { data: section_id ? { section_id } : {} }).then(r => r.data),
};

export const libraries = {
  list:   ()         => api.get('/libraries').then(r => r.data),
  create: (name)     => api.post('/libraries', { name }).then(r => r.data),
  update: (id, dati) => api.patch(`/libraries/${id}`, dati).then(r => r.data),
  delete: (id)       => api.delete(`/libraries/${id}`).then(r => r.data),
};

// Ebook in BookOrbit. Di là si legge soltanto; qui si scrive solo su conferma.
export const bookorbit = {
  status:     ()        => api.get('/bookorbit/status').then(r => r.data),
  // anteprima: dice cosa cambierebbe senza scrivere niente
  sync:       ({ anteprima = false } = {}) =>
    api.post(`/bookorbit/sync${anteprima ? '?anteprima=1' : ''}`).then(r => r.data),
  proposals:  ()        => api.get('/bookorbit/proposals').then(r => r.data),
  items:      (params)  => api.get('/bookorbit/items', { params }).then(r => r.data),
  // abbinamenti: [{ bookorbit_id, book_id }] — vale per uno o per molti
  link:       (abbinamenti) => api.post('/bookorbit/link', { abbinamenti }).then(r => r.data),
  unlink:     (ids)     => api.post('/bookorbit/unlink', { ids }).then(r => r.data),
  ignore:     (ids)     => api.post('/bookorbit/ignore', { ids }).then(r => r.data),
  restore:    (ids)     => api.post('/bookorbit/restore', { ids }).then(r => r.data),
  create:     (ids, { anteprima = false } = {}) =>
    api.post('/bookorbit/create', { ids, anteprima }).then(r => r.data),
  // credenziali: la password si manda solo quando cambia, e non torna mai indietro
  credenziali:        ()     => api.get('/bookorbit/credenziali').then(r => r.data),
  salvaCredenziali:   (dati) => api.put('/bookorbit/credenziali', dati).then(r => r.data),
  dimenticaCredenziali: ()   => api.delete('/bookorbit/credenziali').then(r => r.data),
};

export const wishlist = {
  list:    (params) => api.get('/wishlist', { params }).then(r => r.data),
  create:  (data)  => api.post('/wishlist', data).then(r => r.data),
  update:  (id, data) => api.patch(`/wishlist/${id}`, data).then(r => r.data),
  delete:  (id)    => api.delete(`/wishlist/${id}`).then(r => r.data),
  acquire: (id)    => api.post(`/wishlist/${id}/acquire`).then(r => r.data),
};

export const search = {
  quick:    (q, limit) => api.get('/search', { params: { q, limit } }).then(r => r.data),
  advanced: (q)        => api.get('/search/advanced', { params: { q } }).then(r => r.data),
};

export const stats = {
  get: (year) => api.get('/stats', { params: { year } }).then(r => r.data),
};

export const genres = {
  list: () => api.get('/genres').then(r => r.data),
};

export const importApi = {
  search:           (data) => api.post('/import/search', data).then(r => r.data),
  goodreadsSearch:  (query) => api.post('/import/goodreads/search', { query }).then(r => r.data),
  goodreadsDetail:  (id, reviews) => api.get(`/import/goodreads/${id}`, { params: { reviews } }).then(r => r.data),
  goodreadsCSV:     (file) => {
    const fd = new FormData(); fd.append('file', file);
    return api.post('/import/goodreads/csv', fd).then(r => r.data);
  },
  goodreadsCSVConfirm: (rows, skip) => api.post('/import/goodreads/csv/confirm', { rows, skip_duplicates: skip }).then(r => r.data),
  importBook:       (data) => api.post('/import/book', data).then(r => r.data),
};

export const publishers = {
  list:   (params) => api.get('/publishers', { params }).then(r => r.data),
  books:  (name)   => api.get(`/publishers/${encodeURIComponent(name)}/books`).then(r => r.data),
  merge:  (keep_name, merge_name) => api.post('/publishers/merge', { keep_name, merge_name }).then(r => r.data),
  series: (name)   => api.get(`/publishers/${encodeURIComponent(name)}/series`).then(r => r.data),
};

export const prices = {
  // params: { author, title, keywords }  — keywords può essere ISBN o testo libero
  search: (params) => api.get('/prices/search', { params }).then(r => r.data),
};

export const vicinato = {
  get:        ()         => api.get('/vicinato').then(r => r.data),
  calcola:    (misure)   => api.post('/vicinato/calcola', misure || {}).then(r => r.data),
  applica:    (token)    => api.post('/vicinato/applica', { token }).then(r => r.data),
  libro:      (id)       => api.get(`/vicinato/libro/${id}`).then(r => r.data),
  aggiornaLibro: (id, data) => api.patch(`/vicinato/libro/${id}`, data).then(r => r.data),
  togli:      (id)       => api.delete(`/vicinato/libro/${id}`).then(r => r.data),
  proposta:   (id)       => api.get(`/vicinato/proposta/${id}`).then(r => r.data),
  colloca:    (data)     => api.post('/vicinato/colloca', data).then(r => r.data),
  collocaTutti: ()       => api.post('/vicinato/colloca-tutti').then(r => r.data),
  sezione:    (id, data) => api.patch(`/vicinato/sezioni/${id}`, data).then(r => r.data),
  spostamenti: (limit)   => api.get('/vicinato/spostamenti', { params: { limit } }).then(r => r.data),
  pesi:       ()         => api.get('/vicinato/pesi').then(r => r.data),
  salvaPesi:  (pesi)     => api.put('/vicinato/pesi', pesi).then(r => r.data),
  wikidata:   ()         => api.get('/vicinato/wikidata').then(r => r.data),
  wikidataAvvia: (opz)   => api.post('/vicinato/wikidata/avvia', opz || {}).then(r => r.data),
  wikidataFerma: ()      => api.post('/vicinato/wikidata/ferma').then(r => r.data),
  piano:      (library_id) => api.get('/vicinato/piano', { params: { library_id } }).then(r => r.data),
  ripiano:    (data)     => api.patch('/vicinato/ripiano', data).then(r => r.data),
  applicaPiano: (library_id) => api.post('/vicinato/piano/applica', { library_id }).then(r => r.data),
};

export const cestino = {
  list:       ()   => api.get('/cestino').then(r => r.data),
  ripristina: (id) => api.post(`/cestino/${id}/ripristina`).then(r => r.data),
  elimina:    (id) => api.delete(`/cestino/${id}`).then(r => r.data),
  svuota:     ()   => api.delete('/cestino').then(r => r.data),
};

export const copies = {
  list:   (book_id)  => api.get('/copies', { params: { book_id } }).then(r => r.data),
  create: (data)     => api.post('/copies', data).then(r => r.data),
  update: (id, data) => api.patch(`/copies/${id}`, data).then(r => r.data),
  delete: (id)       => api.delete(`/copies/${id}`).then(r => r.data),
};

export const works = {
  list:     (search)   => api.get('/works', { params: { search } }).then(r => r.data),
  get:      (id)       => api.get(`/works/${id}`).then(r => r.data),
  proposte: ()         => api.get('/works/proposte').then(r => r.data),
  ignora:   (firma)    => api.post('/works/proposte/ignora', { firma }).then(r => r.data),
  create:   (data)     => api.post('/works', data).then(r => r.data),
  update:   (id, data) => api.patch(`/works/${id}`, data).then(r => r.data),
  delete:   (id)       => api.delete(`/works/${id}`).then(r => r.data),
  aggiungi: (id, book_id, relation) => api.post(`/works/${id}/libri`, { book_id, relation }).then(r => r.data),
  togli:    (id, bookId) => api.delete(`/works/${id}/libri/${bookId}`).then(r => r.data),
};

export const arricchimento = {
  riepilogo: ()     => api.get('/arricchimento').then(r => r.data),
  avvia:     (opz)  => api.post('/arricchimento/avvia', opz || {}).then(r => r.data),
  ferma:     ()     => api.post('/arricchimento/ferma').then(r => r.data),
  giro:      ()     => api.get('/arricchimento/giro').then(r => r.data),
  libro:     (id, campi) => api.post(`/arricchimento/libro/${id}`, { campi }).then(r => r.data),
  registro:  (params) => api.get('/arricchimento/registro', { params }).then(r => r.data),
  annulla:   (data) => api.post('/arricchimento/annulla', data).then(r => r.data),
};

export const importazione = {
  anteprima: (file, formato) => {
    const fd = new FormData(); fd.append('file', file);
    if (formato) fd.append('formato', formato);
    return api.post('/importazione/anteprima', fd).then(r => r.data);
  },
  conferma: (data) => api.post('/importazione/conferma', data).then(r => r.data),
  storico:  ()     => api.get('/importazione/storico').then(r => r.data),
  get:      (id)   => api.get(`/importazione/${id}`).then(r => r.data),
};

export const inventario = {
  zone:    ()         => api.get('/inventario/zone').then(r => r.data),
  list:    ()         => api.get('/inventario').then(r => r.data),
  apri:    (data)     => api.post('/inventario', data).then(r => r.data),
  get:     (id)       => api.get(`/inventario/${id}`).then(r => r.data),
  leggi:   (id, data) => api.post(`/inventario/${id}/leggi`, data).then(r => r.data),
  elenco:  (id, codici) => api.post(`/inventario/${id}/elenco`, { codici }).then(r => r.data),
  annullaLettura: (id, scanId) => api.delete(`/inventario/${id}/letture/${scanId}`).then(r => r.data),
  chiudi:  (id, segna_mancanti) => api.post(`/inventario/${id}/chiudi`, { segna_mancanti }).then(r => r.data),
  riapri:  (id)       => api.post(`/inventario/${id}/riapri`).then(r => r.data),
  elimina: (id)       => api.delete(`/inventario/${id}`).then(r => r.data),
};

export const settings = {
  get:    ()     => api.get('/settings').then(r => r.data),
  save:   (data) => api.put('/settings', data).then(r => r.data),
  backup: ()     => { window.open('/api/settings/backup', '_blank'); },
  uploadBackground: (file) => {
    const fd = new FormData();
    fd.append('image', file);
    return api.post('/settings/background-image', fd).then(r => r.data);
  },
  listBackgrounds: () => api.get('/settings/backgrounds').then(r => r.data),
  deleteBackground: (filename) => api.delete(`/settings/backgrounds/${encodeURIComponent(filename)}`).then(r => r.data),
};

export default api;
