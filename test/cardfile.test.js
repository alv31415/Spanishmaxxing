// Many cards from a file: reading the table (lib/csv.js, public/shared/text-of.js), the preview and adding (lib/cardfile.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb } from '../lib/db.js';
import { createNote, getNote } from '../lib/notes.js';
import { counts } from '../lib/scheduler.js';
import { parseCsv, readTable } from '../lib/csv.js';
import { previewFile, importFile } from '../lib/cardfile.js';
import { textOf } from '../public/shared/text-of.js';
import { ASK_ABOVE, MAX_FILE } from '../public/shared/limits.js';
import { extraFields } from '../public/shared/messages.js';
import { readLinkList } from '../lib/list-sources.js';

const db = openDb();
const deckSize = () => db.prepare('SELECT COUNT(*) n FROM notes').get().n;
const noteOf = (spanish) => getNote(db.prepare('SELECT id FROM notes WHERE spanish = ?').get(spanish).id, db);
const brief = (text) => readTable(text).rows.map((r) => [r.spanish, r.english]);

test('a CSV text is cut into rows and fields, and each row knows its line', () => {
  assert.deepEqual(parseCsv('a,b\n\n"c, d","say ""hi"""\r\n"two\nlines",x\r\nlast'), [
    { line: 1, cells: ['a', 'b'] }, { line: 3, cells: ['c, d', 'say "hi"'] }, { line: 4, cells: ['two\nlines', 'x'] }, { line: 6, cells: ['last'] }]);
  assert.deepEqual(parseCsv('5" of rain,x\n,\n')[0].cells, ['5" of rain', 'x'], 'a quote inside a field is only a quote');
  assert.equal(parseCsv('a\n , \n').length, 1, 'a line of nothing but separators is empty');
  assert.throws(() => parseCsv('a,b\n"c,d\ne,f\n'), (e) => e.status === 400 && /unclosed double quote on line 2/.test(e.message));
});

test('the columns are found by name in either language, or by position', () => {
  assert.deepEqual(readTable('Español;Inglés;Etiquetas\nel pan;bread;food, home\n').rows,
    [{ line: 2, key: 'el pan', spanish: 'el pan', english: 'bread', status: 'ok', notes: '', tags: ['food', 'home'] }], 'semicolons, accents, any order');
  assert.deepEqual(brief('Meaning\tNumber\tWORD\nbread, loaf\t1\tel pan\n'), [['el pan', 'bread, loaf']], 'tabs; columns it does not know are ignored');
  assert.deepEqual(brief('Word,Spanish,English\nx,el pan,bread\n'), [['el pan', 'bread']], '"Spanish" is clearer than "Word"');
  assert.deepEqual(brief('\uFEFFSpanish,English\r\nel pan,bread\r\n'), [['el pan', 'bread']], 'a byte order mark and Windows line ends');
  // a name in several words is the same name: before, such a first line became a card and the columns were read by position
  const worded = readTable('Spanish word,English meaning\nel pan,bread\n');
  assert.deepEqual([worded.headerless, worded.columns.spanish, worded.columns.english, worded.rows.length], [false, 'Spanish word', 'English meaning', 1]);
  assert.deepEqual(brief('English_translation;Spanish phrase\nbread;el pan\n'), [['el pan', 'bread']]);
  assert.deepEqual(brief('Term,Definition\nel pan,bread\n'), [['el pan', 'bread']], 'what flashcard sites call the two columns');
  const bare = readTable('el pan,bread,from the baker\nel vino,wine\n');
  assert.deepEqual([bare.headerless, bare.columns, bare.rows.length, bare.rows[0].line, bare.rows[0].notes],
    [true, { spanish: 'column 1', english: 'column 2', notes: 'column 3', tags: null }, 2, 1, 'from the baker']);
  assert.deepEqual(brief('el pan\nel vino\n'), [['el pan', ''], ['el vino', '']]);
  assert.deepEqual(brief('"uno, dos";x\n'), [['uno, dos', 'x']], 'commas inside quotes do not decide the separator');
  assert.deepEqual(readTable('Spanish\ncancio\u0301n\n').rows[0].spanish, 'canción', 'an accent stored apart is joined to its letter');
});

test('a first line that is a card about words is not taken for column names', () => {
  // these words are names a column may have, but a Spanish one beside its own translation is a card
  assert.deepEqual(brief('palabra,word\ngato,cat\n'), [['palabra', 'word'], ['gato', 'cat']]);
  assert.deepEqual(brief('español,Spanish\ngato,cat\n'), [['español', 'Spanish'], ['gato', 'cat']]);
  assert.deepEqual(brief('inglés,English\ngato,cat\n'), [['inglés', 'English'], ['gato', 'cat']]);
  assert.deepEqual(brief('Palabra,Spanish,English\nx,gato,cat\n'), [['gato', 'cat']], 'with a column for the other language they are names after all');
  assert.deepEqual(readTable('frase,sentence\ngato,cat\n').columns.spanish, 'frase', 'one known name: it could be either, so the preview says what was done');
});

test('the separator is the one that cuts the lines alike, not the one there is most of', () => {
  assert.deepEqual(brief('echar;to throw, to pour, to fire\ngato;cat\n'), [['echar', 'to throw, to pour, to fire'], ['gato', 'cat']]);
  assert.deepEqual(brief('echar;to throw, to pour\nhola;hello, hi\n'), [['echar', 'to throw, to pour'], ['hola', 'hello, hi']], 'both on every line: the first one in the line');
  assert.deepEqual(brief('echar,to throw; to pour; to fire\ngato,cat\n'), [['echar', 'to throw; to pour; to fire'], ['gato', 'cat']], 'the other way round');
  assert.deepEqual(brief('sí, claro;yes, of course\ngato;cat\n'), [['sí, claro', 'yes, of course'], ['gato', 'cat']]);
  assert.deepEqual(brief('sí, claro\tyes, sure\n'), [['sí, claro', 'yes, sure']], 'a tab is never part of a meaning');
});

test('a row with more fields than the file has columns is pointed out, by its line', () => {
  const extra = (text) => readTable(text).extra;
  // a comma inside a meaning, without quotes around it: "to pour" is a third field, and the file has two columns
  assert.deepEqual(extra('Spanish,English\nechar,to throw, to pour\nel pan,bread\n"echar de menos","to miss, to long for"\n'), { count: 1, rows: [2], separator: ',' });
  assert.equal(extra('Spanish,English\nel pan,bread,,\n').count, 0, 'empty fields at the end are not fields too many');
  assert.equal(extra('Spanish,Number,English\nel pan,1,bread\n').count, 0, 'a column the app does not read is still a column');
  // without column names: most rows say how many fields a row has
  assert.deepEqual(extra('el pan,bread\nechar,to throw, to pour\nla uva,grape\n'), { count: 1, rows: [2], separator: ',' });
  // many of them: all are counted, the first five are named
  const many = extra('Spanish;English\n' + Array.from({ length: 8 }, (_, i) => `palabra ${'abcdefgh'[i]};one;two`).join('\n'));
  assert.deepEqual(many, { count: 8, rows: [2, 3, 4, 5, 6], separator: ';' });
  // both previews pass it on, and the page says it in a sentence
  assert.deepEqual(previewFile('Spanish,English\nechar,to throw, to pour\n', db).extra.rows, [2]);
  assert.deepEqual(readLinkList('Spanish,English\nel pan,bread\nechar,to throw, to pour\n').extra.rows, [3]);
  assert.equal(extraFields({ count: 1, rows: [2], separator: ',' }),
    'Line 2 has more fields than the file has columns, so part of it may be missing or in the wrong place. If a field has a comma in it, put double quotes around that field.');
  assert.match(extraFields({ count: 3, rows: [2, 5, 9], separator: '\t' }), /^Lines 2, 5 and 9 have more fields than the file has columns, so part of them .* has a tab in it/);
  assert.match(extraFields(many), /^8 lines have more fields than the file has columns \(the first are lines 2, 3, 4, 5 and 6\), so part of them .* has a semicolon in it/);
  assert.equal(extraFields({ count: 0, rows: [], separator: ',' }), '');
  assert.match(extraFields({ count: 1, rows: [4], separator: ',' }, 'row'), /^Row 4 has more fields/, 'for a preview that numbers its rows and not its lines');
});

test('a file that is not a list of cards is refused with a reason', () => {
  const refused = (text, pattern, code = 400) => assert.throws(() => previewFile(text, db), (e) => e.status === code && pattern.test(e.message));
  refused('', /empty/);
  refused('\n,,\n', /empty/);
  refused('Spanish,English\n', /but no cards/);
  refused('English,Notes\nbread,x\n', /no column named Spanish/);
  refused('Spanish\n\uFFFD\n', /CSV UTF-8/);
  refused('PK\u0003\u0004\0\0', /CSV UTF-8/); // how an .xlsx file begins
  refused(undefined, /No file/);
  refused('x'.repeat(MAX_FILE + 1), /The limit is 20 MB/, 413);
});

test('letters are read right whichever program saved the file', () => {
  const text = 'mañana,¿Qué?,canción,ÁRBOL';
  const mac = { ñ: 0x96, '¿': 0xC0, é: 0x8E, ó: 0x97, Á: 0xE7 }, windows = { ñ: 0xF1, '¿': 0xBF, é: 0xE9, ó: 0xF3, Á: 0xC1 };
  const stored = (table) => Uint8Array.from([...text], (c) => table[c] ?? c.charCodeAt(0));
  assert.equal(textOf(new TextEncoder().encode(text)), text, 'UTF-8');
  assert.equal(textOf(stored(windows)), text, 'Excel on Windows');
  assert.equal(textOf(stored(mac)), text, 'Excel on a Mac');
  const wide = Buffer.from('\uFEFF' + text, 'utf16le');
  assert.equal(textOf(new Uint8Array(wide)), text, 'UTF-16');
  assert.equal(textOf(new Uint8Array(Buffer.from(wide).swap16())), text, 'UTF-16, the other way round');
});

const FILE = `Spanish,English,Notes,Tags
el paraguas,umbrella,black,weather; things
echar,"to throw, to pour",,
¡Hola!,hi there,,
123,x,,
,nothing,,
El Paraguas,again,,
el perro,,,
gato,cat,,
zzqxv,,,
${'a'.repeat(301)},x,,
`;

test('the preview says what would happen to every row, and stores nothing', () => {
  const hola = createNote({ spanish: 'hola', english: 'hello' }), cat = createNote({ spanish: 'el gato', english: 'cat' });
  const seen = previewFile(FILE, db);
  assert.deepEqual(seen.sample.map((r) => [r.line, r.status]), [[2, 'new'], [3, 'new'], [4, 'have'], [5, 'bad'], [6, 'bad'], [7, 'twice'], [8, 'new'], [9, 'new'], [10, 'bad'], [11, 'bad']]);
  assert.deepEqual(seen.counts, { rows: 10, new: 4, have: 1, twice: 1, bad: 4, guessed: 1, like: 1 });
  const row = (line) => seen.sample.find((r) => r.line === line);
  assert.equal(row(3).english, 'to throw, to pour');
  assert.equal(row(4).noteId, hola, 'capitals and punctuation do not make it another card');
  assert.deepEqual([5, 6, 10, 11].map((l) => row(l).why), ['no word in the Spanish', 'no Spanish', 'no English, and the dictionary does not know it', 'the Spanish is longer than 300 characters']);
  assert.match(row(8).english, /dog/, 'the meaning from the dictionary is shown before it is on a card');
  assert.deepEqual(row(9).like, { id: cat, spanish: 'el gato' }, 'the same word without its article is pointed out');
  assert.deepEqual(seen.notAdded.map((r) => r.line), [4, 5, 6, 7, 10, 11]);
  assert.equal(deckSize(), 2);
});

test('adding does what the preview said, as ordinary new cards of your own', () => {
  createNote({ spanish: 'hola', english: 'hello' });
  const promised = previewFile(FILE, db);
  const done = importFile(FILE, { tags: ['from file'] }, db);
  assert.deepEqual([done.added, deckSize()], [promised.counts.new, 5]);
  const [umbrella, dog] = [noteOf('el paraguas'), noteOf('el perro')];
  assert.deepEqual([umbrella.english, umbrella.notes, umbrella.source, umbrella.needs_check], ['umbrella', 'black', 'import', 0]);
  assert.deepEqual(umbrella.tags.map((t) => t.name ?? t).sort(), ['from file', 'things', 'weather']);
  assert.deepEqual([dog.english, dog.needs_check], [promised.sample.find((r) => r.spanish === 'el perro').english, 1], 'a dictionary meaning is flagged');
  assert.equal(noteOf('hola').english, 'hello', 'a card you have is left as it is');
  assert.ok(counts(Date.now(), db).new >= 5, 'they wait in Review');
  assert.throws(() => importFile(FILE, {}, db), (e) => e.status === 409 && /already have every card/.test(e.message));
  assert.throws(() => importFile('Spanish\nel vino\n', { tags: 'x' }, db), (e) => e.status === 400);
});

test('if one card fails, none of the file is kept', () => {
  db.exec("CREATE TEMP TRIGGER stop BEFORE INSERT ON main.notes WHEN NEW.spanish = 'el vino' BEGIN SELECT RAISE(ABORT, 'stopped'); END");
  try { assert.throws(() => importFile('Spanish,English\nel pan,bread\nel vino,wine\n', {}, db), /stopped/); } finally { db.exec('DROP TRIGGER temp.stop'); }
  assert.equal(deckSize(), 0);
});

test('more new cards than ASK_ABOVE are added only when the page has asked', () => {
  const letters = 'abcdefghijklmnopqrstuvwxyz', word = (i) => [17576, 676, 26, 1].map((n) => letters[Math.floor(i / n) % 26]).join('');
  const file = 'Spanish,English\n' + Array.from({ length: ASK_ABOVE + 1 }, (_, i) => `${word(i)},${i}`).join('\n');
  assert.throws(() => importFile(file, {}, db), (e) => e.status === 409 && /20001 cards/.test(e.message));
  assert.equal(deckSize(), 0);
});

test('over HTTP: a file may be larger than other requests, but only on its own two addresses', () => withServer(async ({ base }) => {
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = 'Spanish,English,Other\nel pan,bread,' + 'x'.repeat(1.5e6) + '\n';
  const seen = await post('/api/notes/file/preview', { text });
  assert.deepEqual([seen.status, (await seen.json()).counts.new], [200, 1]);
  assert.equal((await (await post('/api/notes/file', { text, tags: ['t'] })).json()).added, 1);
  assert.equal((await post('/api/notes', { spanish: 'x', notes: 'x'.repeat(1.5e6) })).status, 413);
}));
