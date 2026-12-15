/* ISBN: pulizia, controllo della cifra di verifica, conversione fra le due
   forme. Due record con 88-459-2148-3 e 9788845921483 sono lo stesso libro,
   e il confronto per i doppioni deve saperlo. */

function pulisci(s) {
  return String(s || '').toUpperCase().replace(/[^0-9X]/g, '');
}

function valido10(s) {
  if (!/^[0-9]{9}[0-9X]$/.test(s)) return false;
  let somma = 0;
  for (let i = 0; i < 10; i++) somma += (s[i] === 'X' ? 10 : +s[i]) * (10 - i);
  return somma % 11 === 0;
}

function valido13(s) {
  if (!/^[0-9]{13}$/.test(s)) return false;
  let somma = 0;
  for (let i = 0; i < 13; i++) somma += +s[i] * (i % 2 ? 3 : 1);
  return somma % 10 === 0;
}

function da10a13(s) {
  const base = '978' + s.slice(0, 9);
  let somma = 0;
  for (let i = 0; i < 12; i++) somma += +base[i] * (i % 2 ? 3 : 1);
  return base + ((10 - (somma % 10)) % 10);
}

function da13a10(s) {
  if (!s.startsWith('978')) return null;      // i 979 non hanno forma a 10 cifre
  const base = s.slice(3, 12);
  let somma = 0;
  for (let i = 0; i < 9; i++) somma += +base[i] * (10 - i);
  const c = (11 - (somma % 11)) % 11;
  return base + (c === 10 ? 'X' : String(c));
}

/* { isbn13, isbn10 } se l'input è un ISBN valido, altrimenti null. */
function normalizzaIsbn(input) {
  const s = pulisci(input);
  if (s.length === 10 && valido10(s)) return { isbn13: da10a13(s), isbn10: s };
  if (s.length === 13 && valido13(s)) return { isbn13: s, isbn10: da13a10(s) };
  return null;
}

/* Chiave di confronto: sempre la forma a 13 cifre. */
function chiaveIsbn(input) {
  return normalizzaIsbn(input)?.isbn13 || null;
}

module.exports = { normalizzaIsbn, chiaveIsbn, pulisci };
