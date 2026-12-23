// Builds data/reference.db from two open datasets (downloaded into data/raw/ on first run):
//   Wiktionary     Spanish entries of the English Wiktionary, as extracted by kaikki.org: meanings,
//                  gender, etymology, conjugation tables, example sentences (about 100 MB)
//   FrequencyWords the 50,000 most frequent words in Spanish film subtitles
// Safe to re-run: it only rebuilds reference data and never touches data/user.db.
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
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
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status}) for ${url}`);
  // write under another name first, so a download that is cut off is never mistaken for a finished one
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest + '.part'));
  renameSync(dest + '.part', dest);
}

const db = openDb();
const rank = new Map(); // word -> 1 for the most frequent, 2 for the next, …
for (const line of readFileSync(path.join(RAW, 'es_50k.txt'), 'utf8').split('\n')) {
  const word = line.split(' ')[0].normalize('NFC');
  if (word && !rank.has(word)) rank.set(word, rank.size + 1);
}

console.log('reading Wiktionary (a minute or so) …');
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
  const lines = createInterface({ input: createReadStream(path.join(RAW, 'wiktionary-es.jsonl.gz')).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    const e = parseEntry(JSON.parse(line));
    for (const f of e.forms) insForm.run(f.form, f.lemma, f.how);
    if (!e.senses.length) continue;
    insWord.run(++id, e.word, e.pos, e.gender, JSON.stringify(e.senses), e.etymology, rank.get(e.word) ?? null);
    for (const r of e.roots) insRoot.run(e.word, r.lang, r.term);
    for (const other of e.links) { insLink.run(e.word, other); insLink.run(other, e.word); }
    if (e.conjugation) insConj.run(e.word, JSON.stringify(e.conjugation));
    for (const x of e.examples) insExample.run(e.word, x.spanish, x.english, x.quote);
  }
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
