// Reads a list of cards written as a table: a CSV file, one card per line.
//
//   Spanish,English,Notes,Tags
//   el paraguas,umbrella,,weather
//   echar,"to throw, to pour",also: to miss (echar de menos),verbs
//
// This is the only place that understands such a table, whoever sent it. It knows nothing about your
// deck: text in, rows out. Two things use it: lib/cardfile.js, for a file of your own (the Add page), and
// lib/list-sources.js, for a word list at a link you gave (the Discover page).
// The text is somebody else's as far as the app can tell, so nothing in it is trusted: every field is
// checked and has a longest length, and a row that cannot be a card is reported with the reason.
import { cardKey, hasWord, plain, tidySpanish } from '../public/shared/spanish.js';
import { tidyLine } from '../public/shared/tidy.js';
import { MAX_FILE } from '../public/shared/limits.js';
import { httpError } from './errors.js';

const MAX_SPANISH = 300, MAX_ENGLISH = 500, MAX_NOTES = 2000; // characters; a longer field does not belong on a flashcard
const MAX_TAGS = 10; // for one card

// The names a column may have in the first line. Capitals and accents do not matter ("Español" is
// found as "espanol"). The clearest names come first: in a file with both "Spanish" and "Word",
// "Spanish" is the one meant.
const COLUMNS = {
  spanish: ['spanish', 'espanol', 'castellano', 'palabra', 'frase', 'word', 'phrase', 'front', 'words', 'palabras', 'vocabulary', 'vocabulario'],
  english: ['english', 'ingles', 'meaning', 'translation', 'definition', 'significado', 'traduccion', 'back', 'meanings'],
  notes: ['notes', 'note', 'notas', 'nota', 'comment'],
  tags: ['tags', 'tag', 'etiquetas', 'etiqueta'],
};

/**
 * Which character separates the fields. A CSV file uses commas, but a spreadsheet set to a language
 * that writes numbers as "3,5" (Spanish, for one) saves with semicolons, and "tab-separated" files use
 * the tab key's character. The first line decides: whichever of the three it holds most of, not
 * counting any inside quotes.
 */
function separatorOf(text) {
  const first = text.slice(0, text.search(/[\r\n]|$/)).replace(/"[^"]*"/g, '');
  const count = (sep) => first.split(sep).length - 1;
  return [',', ';', '\t'].reduce((best, sep) => (count(sep) > count(best) ? sep : best));
}

/**
 * A CSV text as rows of fields: [{ line, cells }], without the empty lines. `line` is where the row starts, counted from 1.
 * A field that itself contains the separator is wrapped in double quotes ("to throw, to pour"), and a
 * double quote inside such a field is written twice. A quote only counts as a wrapper at the start of a field.
 */
export function parseCsv(text, sep = ',') {
  const rows = [];
  let cells = [], field = '', quoted = false;
  let line = 1, start = 1, opened = 0; // the line being read, where this row began, where the last quote was opened
  const endRow = () => {
    cells.push(field);
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells });
    cells = []; field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const newLine = c === '\n' || (c === '\r' && text[i + 1] !== '\n'); // Windows ends a line with both; count it once
    if (newLine) line++;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && !field.trim()) { quoted = true; opened = line; field = ''; }
    else if (c === sep) { cells.push(field); field = ''; }
    else if (newLine) { endRow(); start = line; }
    else if (c !== '\r') field += c;
  }
  // Without this, one forgotten quote would quietly swallow the rest of the file into a single field.
  if (quoted) throw httpError(400, `There’s an unclosed double quote on line ${opened}. Fix it and try again.`);
  endRow();
  return rows;
}

/**
 * The cards of a table: { rows, columns, headerless }.
 *   rows     [{ line, key, spanish, english, notes, tags, status }] with status
 *              'ok'     a card ('' for what the file does not give)
 *              'twice'  the same words as an earlier row: the first one counts
 *              'bad'    not a card; `why` says what is wrong
 *   columns  { spanish, english, notes, tags }: what each was read from, null when the file has no such column
 */
export function readTable(text) {
  if (typeof text !== 'string') throw httpError(400, 'No file was sent.');
  if (Buffer.byteLength(text) > MAX_FILE) throw httpError(413, `The file is too large. The limit is ${MAX_FILE / 1024 / 1024} MB.`);
  text = text.replace(/^\uFEFF/, ''); // some files start with an invisible "byte order mark"
  // \uFFFD is what a letter turns into when it could not be read; \0 is never in a text
  if (/[\uFFFD\0]/.test(text)) throw httpError(400, 'This file couldn’t be read. Try saving it from your spreadsheet as “CSV UTF-8”.');
  const table = parseCsv(text, separatorOf(text));
  if (!table.length) throw httpError(400, 'The file is empty.');

  // Which column is which: named in the first line or, when that is already a card, by position.
  const names = table[0].cells.map((c) => plain(c.trim()));
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([field, known]) => {
    const name = known.find((k) => names.includes(k));
    return [field, name ? names.indexOf(name) : -1];
  }));
  const headerless = at.spanish < 0;
  if (headerless) {
    // "English,Notes" names its columns, but not the one that matters
    if (at.english >= 0) throw httpError(400, 'The file has no column named Spanish. Its first line should name the columns, for example: Spanish,English');
    const width = Math.max(...table.slice(0, 20).map((row) => row.cells.length));
    Object.assign(at, { spanish: 0, english: width > 1 ? 1 : -1, notes: width > 2 ? 2 : -1, tags: -1 });
  }

  // Without invisible characters, one space between words, and é as one character (see tidy.js and tidySpanish()).
  const cell = (row, i) => (i < 0 ? '' : tidyLine(row.cells[i]).normalize('NFC'));
  const seen = new Set();
  const rows = (headerless ? table : table.slice(1)).map((row) => {
    const spanish = tidySpanish(cell(row, at.spanish)), english = cell(row, at.english), notes = cell(row, at.notes), key = cardKey(spanish);
    // cut to length, so that a row that is refused for being too long can still be shown
    const out = { line: row.line, key, spanish: spanish.slice(0, MAX_SPANISH), english: english.slice(0, MAX_ENGLISH) };
    const bad = (why) => ({ ...out, status: 'bad', why });
    if (!hasWord(spanish)) return bad(spanish ? 'no word in the Spanish' : 'no Spanish');
    if (spanish.length > MAX_SPANISH) return bad(`the Spanish is longer than ${MAX_SPANISH} characters`);
    if (english.length > MAX_ENGLISH) return bad(`the English is longer than ${MAX_ENGLISH} characters`);
    if (notes.length > MAX_NOTES) return bad(`the notes are longer than ${MAX_NOTES} characters`);
    if (seen.has(key)) return { ...out, status: 'twice' };
    seen.add(key);
    const tags = cell(row, at.tags).split(/[;,]/).map((t) => t.trim()).filter(Boolean).slice(0, MAX_TAGS);
    return { ...out, status: 'ok', notes, tags };
  });
  if (!rows.length) throw httpError(400, 'The file has column names but no cards.');
  const from = (i) => (i < 0 ? null : headerless ? `column ${i + 1}` : tidyLine(table[0].cells[i]));
  return { rows, headerless, columns: Object.fromEntries(Object.entries(at).map(([field, i]) => [field, from(i)])) };
}
