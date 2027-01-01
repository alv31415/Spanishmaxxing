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
const EXTRA_LISTED = 5; // how many of the rows with too many fields are named by their line

// The names a column may have in the first line. Capitals and accents do not matter ("Español" is
// found as "espanol"), nor whether a name is written in one word or several ("Spanish word" and
// "English_meaning" are compared as "spanishword" and "englishmeaning"). The clearest names come first:
// in a file with both "Spanish" and "Word", "Spanish" is the one meant.
const COLUMNS = {
  spanish: ['spanish', 'espanol', 'castellano', 'spanishword', 'spanishphrase', 'palabra', 'frase', 'word', 'phrase', 'term', 'front', 'words', 'palabras', 'vocabulary', 'vocabulario'],
  english: ['english', 'ingles', 'englishmeaning', 'englishtranslation', 'meaning', 'translation', 'definition', 'definitions', 'significado', 'traduccion', 'back', 'meanings'],
  notes: ['notes', 'note', 'notas', 'nota', 'comment'],
  tags: ['tags', 'tag', 'etiquetas', 'etiqueta'],
};
const IN_SPANISH = ['espanol', 'castellano', 'palabra', 'frase', 'palabras', 'vocabulario', 'ingles', 'significado', 'traduccion']; // those of the first two that are Spanish words

/**
 * Is this first line, in which a column name was found, really a card? "palabra,word" is: a Spanish word
 * and its translation, which both happen to be names for the same column. Names for that same column in both
 * languages, and none for the column of the other language, is not how anybody names the columns of a list.
 */
function isCardAboutWords(names) {
  const spanish = names.filter((n) => COLUMNS.spanish.includes(n)), english = names.filter((n) => COLUMNS.english.includes(n));
  if (spanish.length && english.length) return false;
  const found = [...spanish, ...english];
  return found.some((n) => IN_SPANISH.includes(n)) && found.some((n) => !IN_SPANISH.includes(n));
}

/**
 * Which character separates the fields. A CSV file uses commas, but a spreadsheet set to a language
 * that writes numbers as "3,5" (Spanish, for one) saves with semicolons, and "tab-separated" files use
 * the tab key's character. Meanings hold commas and semicolons too ("echar;to throw, to pour"), so how
 * many there are says little. What sets the separator apart is that every line has it. So, looking at the first
 * lines and not inside quotes, the best of the three is, in this order:
 *   1. the one on the most lines
 *   2. a tab, which nobody writes inside a meaning
 *   3. the one whose number differs least from line to line
 *   4. the one that comes first in the first line: a meaning only starts after the separator
 */
function separatorOf(text) {
  const lines = text.slice(0, 50_000).split(/[\r\n]+/).filter((line) => line.trim()).slice(0, 20).map((line) => line.replace(/"[^"]*"/g, ''));
  const score = (sep) => {
    const counts = lines.map((line) => line.split(sep).length - 1).filter(Boolean);
    const place = (lines[0] ?? '').indexOf(sep);
    return { sep, on: counts.length, tab: sep === '\t' ? 1 : 0, spread: Math.max(0, ...counts) - Math.min(...counts), place: place < 0 ? Infinity : place };
  };
  const [best] = [',', ';', '\t'].map(score).filter((s) => s.on)
    .sort((a, b) => b.on - a.on || b.tab - a.tab || a.spread - b.spread || a.place - b.place);
  return best?.sep ?? ','; // none at all: a single column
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
 *   extra    { count, rows, separator }: the rows with more fields than the file has columns, by the line they
 *            start on (the first few). That is nearly always a comma inside a meaning without quotes around it
 *            ("echar,to throw, to pour"): the row is still read, but what comes after the comma is not where it belongs.
 */
export function readTable(text) {
  if (typeof text !== 'string') throw httpError(400, 'No file was sent.');
  if (Buffer.byteLength(text) > MAX_FILE) throw httpError(413, `The file is too large. The limit is ${MAX_FILE / 1024 / 1024} MB.`);
  text = text.replace(/^\uFEFF/, ''); // some files start with an invisible "byte order mark"
  // \uFFFD is what a letter turns into when it could not be read; \0 is never in a text
  if (/[\uFFFD\0]/.test(text)) throw httpError(400, 'This file couldn’t be read. Try saving it from your spreadsheet as “CSV UTF-8”.');
  const separator = separatorOf(text), table = parseCsv(text, separator);
  if (!table.length) throw httpError(400, 'The file is empty.');

  // Which column is which: named in the first line or, when that is already a card, by position.
  const names = table[0].cells.map((c) => plain(c.trim()).replace(/[\s_.-]+/g, ''));
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([field, known]) => {
    const name = known.find((k) => names.includes(k));
    return [field, name ? names.indexOf(name) : -1];
  }));
  const aCard = isCardAboutWords(names), headerless = at.spanish < 0 || aCard;
  if (headerless) {
    // "English,Notes" names its columns, but not the one that matters
    if (at.english >= 0 && !aCard) throw httpError(400, 'The file has no column named Spanish. Its first line should name the columns, for example: Spanish,English');
    const width = Math.max(...table.slice(0, 20).map((row) => row.cells.length));
    Object.assign(at, { spanish: 0, english: width > 1 ? 1 : -1, notes: width > 2 ? 2 : -1, tags: -1 });
  }

  // How many fields a row should have. With column names: as many as there are names. Without: as many as most
  // rows have (of two numbers that are as common, the larger). Empty fields at the end of a row do not count.
  const filled = (row) => row.cells.findLastIndex((c) => c.trim()) + 1;
  let columns = filled(table[0]);
  if (headerless) {
    const howOften = new Map();
    for (const row of table) howOften.set(filled(row), (howOften.get(filled(row)) ?? 0) + 1);
    [[columns]] = [...howOften].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  }
  const tooLong = (headerless ? table : table.slice(1)).filter((row) => filled(row) > columns).map((row) => row.line);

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
  return {
    rows, headerless, columns: Object.fromEntries(Object.entries(at).map(([field, i]) => [field, from(i)])),
    extra: { count: tooLong.length, rows: tooLong.slice(0, EXTRA_LISTED), separator },
  };
}
