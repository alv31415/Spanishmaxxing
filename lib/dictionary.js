// Looking Spanish up in the reference data (data/reference.db): what a word means, which dictionary
// word an inflected form belongs to (casando -> casar), and the gender of nouns.
// Nothing here knows about your cards. Origins and the breakdown tree are in lib/breakdown.js.
import { openDb } from './db.js';
import { bareWord, isArticle, stress, wordsOf } from '../public/shared/spanish.js';

/** Cuts text to `max` characters, ending in … when something was cut. */
export const shorten = (s, max = 60) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);

// Little grammar words come first when a spelling has several entries: "para" is "for" before it is a noun.
const GRAMMAR = new Set(['prep', 'conj', 'pron', 'article', 'det', 'contraction', 'num']);
const PLAIN = new Set(['noun', 'verb', 'adj', 'adv', 'intj', 'phrase', 'proverb', 'prep_phrase']);
const weight = (e) => (e.senses.every((s) => s.old) ? 3 : GRAMMAR.has(e.pos) ? 0 : PLAIN.has(e.pos) ? 1 : 2);

const POS_NAMES = { adj: 'adjective', adv: 'adverb', prep: 'preposition', conj: 'conjunction', pron: 'pronoun', det: 'determiner', intj: 'interjection', num: 'number', name: 'proper name' };
export const posName = (pos) => POS_NAMES[pos] || pos.replace('_', ' ');

// The smallest words, said plainly: [part of speech, meaning]. The dictionary describes these instead of
// translating them ("used as an emphatic pronoun or as an expletive"), or puts a rare use first.
const SMALL_WORDS = {
  el: ['article', 'the'], la: ['article', 'the'], los: ['article', 'the'], las: ['article', 'the'],
  un: ['article', 'a, an'], una: ['article', 'a, an'], unos: ['article', 'some'], unas: ['article', 'some'],
  al: ['contraction', 'to the'], del: ['contraction', 'of the'], yo: ['pron', 'I'],
  mi: ['det', 'my'], mis: ['det', 'my'], tu: ['det', 'your'], tus: ['det', 'your'], su: ['det', 'his/her/its/their'], sus: ['det', 'his/her/its/their'],
  desde: ['prep', 'from, since'], luego: ['adv', 'then, later'], plata: ['noun', 'silver'],
  me: ['pron', 'me, to me, myself'], te: ['pron', 'you, to you, yourself'], nos: ['pron', 'us, to us, ourselves'],
  os: ['pron', 'you, to you, yourselves: several people, in Spain'], se: ['pron', 'himself, herself, itself, themselves'],
  lo: ['pron', 'it, him'], le: ['pron', 'to him, to her, to it'], les: ['pron', 'to them'],
  bien: ['adv', 'well, fine'], hay: ['verb', 'there is, there are'], ya: ['adv', 'already, now'],
};

/** Every dictionary entry spelled exactly like this, the most useful first. */
export function entriesOf(word) {
  const rows = openDb().prepare('SELECT * FROM ref.words WHERE word = ? ORDER BY id').all(word);
  const entries = rows.map((r) => ({ ...r, senses: JSON.parse(r.senses) })).sort((a, b) => weight(a) - weight(b) || a.id - b.id);
  if (!Object.hasOwn(SMALL_WORDS, word)) return entries;
  const [pos, gloss] = SMALL_WORDS[word];
  const same = entries.find((e) => e.pos === pos) ?? { id: 0, word, pos, gender: '', senses: [], etymology: '', rank: null };
  return [{ ...same, senses: [{ gloss }, ...same.senses] }, ...entries.filter((e) => e !== same)];
}

/**
 * Which dictionary words this is a form of: "fue" -> [{ lemma: 'ser', how: '…' }, { lemma: 'ir', … }]
 * A form that is also a command comes as the statement first: gusta is "he, she or it" far more often than "like!".
 */
export const formsOf = (word) => openDb().prepare(`
  SELECT f.lemma, f.how, MIN(COALESCE(w.rank, 99999)) AS rank FROM ref.forms f JOIN ref.words w ON w.word = f.lemma
  WHERE f.form = ? AND f.lemma != f.form GROUP BY f.lemma, f.how ORDER BY rank, f.lemma, f.how LIKE '%imperative%', f.how`).all(word);

const lemmaCache = new Map(); // the dictionary does not change while the app runs
/** All dictionary words a spelling can stand for, itself included if it is one. "cansado" -> cansado, cansar */
export function lemmasOf(word) {
  if (lemmaCache.has(word)) return lemmaCache.get(word);
  const out = new Set(formsOf(word).map((f) => f.lemma));
  if (openDb().prepare('SELECT 1 FROM ref.words WHERE word = ?').get(word)) out.add(word);
  lemmaCache.set(word, out);
  return out;
}

/** The first current meaning of an entry, short enough for a card. */
export function glossOf(entry, max = 60) {
  const gloss = (entry?.senses.find((s) => !s.old) || entry?.senses[0])?.gloss || '';
  const cut = gloss.replace(/\s*\([^)]*\)\s*$/, '').replace(/;.*(female|male) equivalent.*$/, '').trim();
  return shorten(cut || gloss, max);
}

/**
 * The best reading of one word: { word, lemma, how, pos, gender, gloss, rank } or null.
 * `how` says which form it is ("gerund"), or '' when the word is itself a dictionary word.
 * noun: read it as a noun if it can be one, as after an article: la mañana is the morning, not tomorrow.
 */
export function lookupWord(raw, { noun = false } = {}) {
  const word = String(raw).normalize('NFC');
  for (const w of new Set([word, word.toLowerCase()])) {
    const entries = entriesOf(w);
    const own = (noun && entries.find((e) => e.pos === 'noun')) || entries[0], form = formsOf(w)[0];
    // A spelling can be both. Its own entry wins unless that entry is a letter, a name or out of use.
    if (own && (weight(own) < 2 || !form)) return { word: w, lemma: w, how: '', pos: own.pos, gender: own.gender, gloss: glossOf(own), rank: own.rank };
    if (form) {
      const e = entriesOf(form.lemma)[0];
      return { word: w, lemma: form.lemma, how: form.how, pos: e.pos, gender: e.gender, gloss: glossOf(e), rank: e.rank };
    }
  }
  return null;
}

/** A noun with its article: ('gato', 'm') -> "el gato". A feminine noun starting with a stressed a takes el: el agua. */
export function putArticle(noun, gender, plural = false) {
  if (plural) return (gender === 'f' ? 'las ' : 'los ') + noun;
  const stressedA = /^h?[aá]/.test(noun) && stress(noun).index <= 0;
  return (gender === 'f' && !stressedA ? 'la ' : 'el ') + noun;
}

/**
 * The noun with its article, which is how a noun is best learned: "gato" -> "el gato", "mano" -> "la mano".
 * '' when the word is not a noun first of all.
 */
export function withArticle(word) {
  const w = lookupWord(word);
  if (!w || w.how || w.pos !== 'noun') return '';
  const [, gender, plural] = /^([mf])(-?p)?/.exec(w.gender) ?? [];
  return gender ? putArticle(w.word, gender, Boolean(plural)) : '';
}

/** Offline English guess: the dictionary meaning of a word, else word by word. */
export function autoEnglish(text) {
  const whole = lookupWord(wordsOf(text).join(' ')) || lookupWord(bareWord(text), { noun: bareWord(text) !== wordsOf(text).join(' ') });
  if (whole?.how) return { english: `${whole.gloss} (${whole.how} of ${whole.lemma})`, exact: false }; // casando: the meaning is that of casar
  if (whole) return { english: whole.gloss, exact: true };
  const parts = wordsOf(text).map((w, i, all) => (lookupWord(w, { noun: isArticle(all[i - 1]) })?.gloss || '').split(/[;,:]/)[0].trim()).filter(Boolean);
  return { english: parts.join(' · '), exact: false };
}
