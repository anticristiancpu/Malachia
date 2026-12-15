/* Numeri d'inventario: "CP" + sei cifre, unici fra record e copie fisiche.
   I record più vecchi hanno il numero sul libro; da quando esistono le schede
   copia ce l'ha ogni volume. Il controllo guarda entrambi i posti. */
function nuovoInventario(db) {
  const suLibro = db.prepare('SELECT 1 FROM books WHERE inventory_number = ?');
  let suCopia;
  try { suCopia = db.prepare('SELECT 1 FROM copies WHERE inventory_number = ?'); } catch { suCopia = null; }
  let num;
  do {
    num = 'CP' + String(Math.floor(100000 + Math.random() * 900000));
  } while (suLibro.get(num) || (suCopia && suCopia.get(num)));
  return num;
}

module.exports = { nuovoInventario };
