// Builds data/reference.db from two open datasets (downloaded into data/raw/ on first run):
//   Wiktionary     Spanish entries of the English Wiktionary, as extracted by kaikki.org: meanings,
//                  gender, etymology, conjugation tables, example sentences (about 100 MB)
//   FrequencyWords the 50,000 most frequent words in Spanish film subtitles
// Safe to re-run: it only rebuilds reference data. Your cards (data/user.db) are opened, to reach the
// dictionary through the app's own code, but none is changed.
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream';
import path from 'node:path';
import { download } from './download.js';
import { openDb, DATA_DIR, REF_SCHEMA } from '../lib/db.js';
import { parseEntry } from '../lib/wiktionary.js';

const RAW = path.join(DATA_DIR, 'raw');
const SOURCES = {
  'wiktionary-es.jsonl.gz': 'https://kaikki.org/dictionary/Spanish/kaikki.org-dictionary-Spanish.jsonl.gz',
  'es_50k.txt': 'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/es/es_50k.txt',
};

mkdirSync(RAW, { recursive: true });
for (const [file, url] of Object.entries(SOURCES)) {
  const dest = path.join(RAW, file);
  if (existsSync(dest)) continue;
  console.log(`downloading ${file} …`);
  await download(url, dest);
}

/** What to throw when a downloaded file is damaged. The file is deleted, so that running this again downloads it afresh. */
function unreadable(file, why) {
  rmSync(path.join(RAW, file), { force: true });
  return new Error(`${file} could not be read (${why}). It was deleted: run this again to download it afresh.`);
}

/**
 * The lines of a compressed file, one at a time. Unpacked, Wiktionary is far too big to hold in
 * memory whole, so it is read in pieces; the end of a piece is usually the middle of a line, which
 * is kept (`rest`) until the next piece completes it.
 */
async function* linesOf(file) {
  // pipeline() passes a problem in either part on to whoever is reading, which .pipe() does not do
  const pieces = pipeline(createReadStream(path.join(RAW, file)), createGunzip(), () => {}).setEncoding('utf8');
  let rest = '';
  for await (const piece of pieces) {
    const lines = (rest + piece).split('\n');
    rest = lines.pop();
    yield* lines;
  }
  if (rest) yield rest;
}

const db = openDb();
const rank = new Map(); // word -> 1 for the most frequent, 2 for the next, …
for (const line of readFileSync(path.join(RAW, 'es_50k.txt'), 'utf8').split('\n')) {
  const [, word] = /^(\S+) \d+\s*$/.exec(line) ?? []; // "que 14421005": the word, and how often it was counted
  if (word && !rank.has(word.normalize('NFC'))) rank.set(word.normalize('NFC'), rank.size + 1);
}
// A café's log-in page, saved in place of the file, has lines too, but not these.
if (rank.size < 10000) throw unreadable('es_50k.txt', 'it is not the list of frequent words');

console.log('reading Wiktionary (a minute or so) …');
// Everything between BEGIN and COMMIT counts as one single change (a "transaction"). If anything goes
// wrong on the way, ROLLBACK undoes all of it, and the dictionary you had is back as it was.
db.exec('BEGIN');
try {
  // dropped and made again, not just emptied, so that a change to the table definitions takes effect
  for (const t of ['words', 'forms', 'roots', 'links', 'conj', 'examples']) db.exec(`DROP TABLE IF EXISTS ref.${t}`);
  db.exec(REF_SCHEMA);
  const insWord = db.prepare('INSERT INTO ref.words(id, word, pos, gender, senses, etymology, rank) VALUES(?, ?, ?, ?, ?, ?, ?)');
  const insForm = db.prepare('INSERT OR IGNORE INTO ref.forms(form, lemma, how) VALUES(?, ?, ?)');
  const insRoot = db.prepare('INSERT OR IGNORE INTO ref.roots(word, lang, term) VALUES(?, ?, ?)');
  const insLink = db.prepare('INSERT OR IGNORE INTO ref.links(word, other) VALUES(?, ?)');
  const insConj = db.prepare('INSERT OR IGNORE INTO ref.conj(verb, tables) VALUES(?, ?)');
  const insExample = db.prepare('INSERT INTO ref.examples(word, spanish, english, quote) VALUES(?, ?, ?, ?)');
  let id = 0;
  const wiktionary = linesOf('wiktionary-es.jsonl.gz');
  for (;;) {
    let entry;
    // Only this part is about the file: a full disk while storing the words must not cost you the download.
    try {
      const line = await wiktionary.next();
      if (line.done) break;
      if (!line.value.trim()) continue;
      entry = JSON.parse(line.value);
    } catch (e) { throw unreadable('wiktionary-es.jsonl.gz', e.message); }
    const e = parseEntry(entry);
    for (const f of e.forms) insForm.run(f.form, f.lemma, f.how);
    if (!e.senses.length) continue;
    insWord.run(++id, e.word, e.pos, e.gender, JSON.stringify(e.senses), e.etymology, rank.get(e.word) ?? null);
    for (const r of e.roots) insRoot.run(e.word, r.lang, r.term);
    for (const other of e.links) { insLink.run(e.word, other); insLink.run(other, e.word); }
    if (e.conjugation) insConj.run(e.word, JSON.stringify(e.conjugation));
    for (const x of e.examples) insExample.run(e.word, x.spanish, x.english, x.quote);
  }
  if (id < 10000) throw unreadable('wiktionary-es.jsonl.gz', `it holds only ${id} words`);
  // links and forms may name words that have no entry of their own; those lead nowhere
  db.exec('DELETE FROM ref.links WHERE other NOT IN (SELECT word FROM ref.words) OR word NOT IN (SELECT word FROM ref.words)');
  db.exec('DELETE FROM ref.forms WHERE lemma NOT IN (SELECT word FROM ref.words)');
  db.exec('COMMIT');
} catch (e) { db.exec('ROLLBACK'); throw e; }
for (const t of ['words', 'forms', 'roots', 'links', 'conj', 'examples']) {
  console.log(`${t}: ${db.prepare(`SELECT COUNT(*) n FROM ref.${t}`).get().n}`);
}
db.exec('VACUUM ref');
console.log('reference data ready → data/reference.db');
