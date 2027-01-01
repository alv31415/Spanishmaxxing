// What the test files of the word lists share: sample list files, a pretend source, a pretend internet, and
// short names for what the tests look up again and again. The tests themselves are in lists.test.js, list-sources.test.js
// and list-updates.test.js, one file per file of lib/ (link.test.js uses the pretend internet too).
// No test touches the internet.
import assert from 'node:assert/strict';
import { MIN, zipOf } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, setSettings } from '../lib/db.js';
import { createNote, getNote } from '../lib/notes.js';
import { nextCard, answer } from '../lib/scheduler.js';
import { fetchList, listLists, addLink } from '../lib/wordlists.js';
import { checkLists } from '../lib/list-updates.js';

const db = openDb();
export const HOUR = 60 * MIN;
/** Expects `fn` to be refused with this status and a message like `pattern`. */
export const fails = (fn, status, pattern) => assert.rejects(fn, (e) => { assert.equal(e.status, status, e.message); assert.match(e.message, pattern); return true; });

// ---------- a ready-made list ----------
export const zip = (entries) => zipOf('phrases.json', JSON.stringify(entries));
/** One entry of the source: w('gato', 'cat', { rank: 5, gender: 'm' }). A gender makes it a noun. */
export const w = (spanishText, english, { level = 'A1', rank = null, gender = null, pos = gender ? 'noun' : 'verb', spain = null } = {}) => ({
  spanishText, englishText: english.split('; ')[0], englishVariants: english.split('; ').slice(1), cefr: level, partOfSpeech: pos, gender, frequencyRank: rank,
  regionalVariants: spain ? [{ text: spain, region: 'spain' }] : [], forms: [],
});
export const ENTRIES = [
  w('manzana', 'apple', { rank: 30, gender: 'f' }), w('de', 'of; from', { rank: 1, pos: 'preposition' }), w('perro', 'dog', { rank: 40, gender: 'm' }),
  w('comer', 'to eat', { rank: 20 }), w('sandía', 'watermelon', { rank: 70, gender: 'f' }), w('uva', 'grape', { rank: 50, gender: 'f' }),
  w('naranja', 'orange', { rank: 60, gender: 'f' }), w('queso', 'cheese', { rank: 80, gender: 'm' }), w('jugo', 'juice', { rank: 10, gender: 'm', spain: 'zumo' }),
  w('ciudad', 'city', { level: 'A2', rank: 5, gender: 'f' }), w('viajar', 'to travel', { level: 'A2', rank: 6 }),
];
export const WORDS = ['de', 'comer', 'la manzana', 'el perro', 'la uva', 'la naranja', 'la sandía', 'el queso']; // A1, in the order they arrive
export const get = async () => ({ file: zip(ENTRIES), etag: '"1"' });
export const state = (id = 'a1', now = Date.now()) => listLists(now, db).lists.find((l) => l.id === id).fetched;
export const listCards = () => db.prepare("SELECT spanish FROM notes WHERE source = 'list' ORDER BY id").all().map((n) => n.spanish);
export const idOf = (spanish) => db.prepare('SELECT id FROM notes WHERE spanish = ?').get(spanish).id;
/** Fetches the A1 list with these settings, and these cards of your own already there. (helpers.js empties the deck after each test.) */
export async function start(settings = {}, { placement = false, own = [] } = {}) {
  setSettings({ newPerDay: 12, listNewPerDay: 9, ...settings });
  own.forEach((spanish) => createNote({ spanish, english: 'one of my own' }));
  await fetchList('a1', { placement, get });
}
/** Answers every card that can be shown now with "Easy"; returns their Spanish. */
export const studyAll = (now) => { const seen = []; for (let c = nextCard(now); c; c = nextCard(now)) { seen.push(c.spanish); answer(c.id, 4, { now }); } return seen; };

// The source as the tests play it: it holds one version of the file at a time, and answers "unchanged"
// when asked with that version's fingerprint, exactly as the real server does.
export function source(entries, etag) {
  const s = { asked: [], set(e, t) { s.file = zip(e); s.etag = t; } };
  s.set(entries, etag);
  s.get = async (url, known = '') => { s.asked.push(known); return known === s.etag ? { unchanged: true } : { file: s.file, etag: s.etag }; };
  return s;
}
export const change = (patches, more = []) => [...ENTRIES.filter((e) => patches[e.spanishText] !== null).map((e) => ({ ...e, englishText: patches[e.spanishText] ?? e.englishText })), ...more];

// ---------- a pretend internet ----------
export const PUBLIC = '93.184.216.34', OTHER = '151.101.1.1';
/** A pretend internet: `book` says which name is which addresses, `sites` what each address answers. Records every connection made. */
export function internet(book, sites) {
  const calls = [];
  return {
    calls,
    resolve: async (name) => {
      const found = book[name];
      if (!found) throw new Error('ENOTFOUND');
      const list = typeof found === 'function' ? found() : found;
      return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    },
    request: async (url, to, headers, { max, signal }) => {
      calls.push({ url: url.href, to: to.address, headers });
      const answer = sites[url.href];
      if (!answer) return { status: 404, headers: {}, body: Buffer.alloc(0) };
      return typeof answer === 'function' ? answer({ headers, max, signal }) : answer;
    },
  };
}
export const file = (text, headers = {}) => ({ status: 200, headers, body: Buffer.from(text) });
export const moved = (to, status = 302) => ({ status, headers: { location: to }, body: Buffer.alloc(0) });

// ---------- a list from a link ----------
export const LINK = 'https://lists.example/my-words.csv';
// In the order its author wrote it; one word with no English, one repeated, one repeated without its article, one that is no word.
export const LINK_FILE = '\uFEFFPalabra;Inglés;Notas\nla uva;grape;x\nde;of;\nel perro;;\nla naranja;orange;\nla uva;grape again;\nuva;grape;\n123;x;\nla fresa;strawberry;\n';
export const LINK_WORDS = ['la uva', 'de', 'el perro', 'la naranja', 'la fresa'];
export const HEAD = 'Spanish,English\n';
export const play = (text = LINK_FILE, extra = {}) => async () => ({ text, etag: '', modified: '', ...extra });
/** A file with `n` different words, none of which needs the dictionary. (Spelled with letters only: two cards that differ in a number are the same card.) */
export const long = (n) => HEAD + Array.from({ length: n }, (_, i) => `palabra ${String(i).replace(/\d/g, (d) => 'abcdefghij'[d])},word ${i}`).join('\n');
export const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
export const listed = (id) => listLists(Date.now(), db).lists.find((l) => l.id === id);
export const wordsIn = (id) => db.prepare('SELECT spanish FROM list_words WHERE list_id = ? ORDER BY position').all(id).map((w) => w.spanish);
export const card = (spanish) => ({ ...db.prepare('SELECT english, needs_check AS flagged FROM notes WHERE spanish = ?').get(spanish) });
export const tagsOf = (id) => getNote(id, db).tags.map((t) => t.name ?? t);
/** Adds the list, its site allowed. */
export const add = (text = LINK_FILE, { url = LINK, name = 'Class', ...extra } = {}) => addLink(url, { name, trust: true, getLink: play(text, extra) }, db);
/** The source now says `text`; the app is asked to check. */
export const check = (text, now = Date.now(), extra = {}) => checkLists({ getLink: play(text, extra), now, force: true }, db);

// ---------- the server ----------
/** Sends a request to the test's server and gives back { status, body }. */
export const poster = (base) => async (path, body = {}) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
