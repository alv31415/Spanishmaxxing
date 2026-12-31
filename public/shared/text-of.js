// The text of a file, whatever way its letters were stored. The page uses it for a file you choose,
// and the server for a word list it downloads from a link. It takes bytes and gives text and touches nothing else.

const SPANISH = /[áéíóúüñÁÉÍÓÚÜÑ¿¡]/g;
const spanishLetters = (text) => (text.match(SPANISH) || []).length;

/**
 * A file is a row of numbers, and there are several schemes ("encodings") for which number means which
 * letter. Read with the wrong one, "mañana" turns into "maÃ±ana" or "maÒana".
 *   UTF-8         nearly everything today. Bytes in another scheme are almost never valid UTF-8, so
 *                 reading strictly (fatal: true) and failing is a good test.
 *   UTF-16        a spreadsheet's "Unicode text". It announces itself with two marker bytes at the start.
 *   Windows-1252  a plain "CSV" saved by Excel on Windows
 *   Macintosh     the same, saved by Excel on a Mac
 * The last two accept any bytes at all, so neither ever fails. The test is what comes out: read the
 * right way, a list of Spanish words has more Spanish letters in it.
 */
export function textOf(bytes) {
  const read = (scheme, options) => new TextDecoder(scheme, options).decode(bytes);
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return read('utf-16le');
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return read('utf-16be');
  try { return read('utf-8', { fatal: true }); } catch { /* not UTF-8: one of the two below */ }
  const windows = read('windows-1252'), mac = read('macintosh');
  return spanishLetters(mac) > spanishLetters(windows) ? mac : windows;
}
