// Turns SpanishForge's file into the four word lists of the Discover page (lib/wordlists.js has the rest).
//
// SpanishForge (https://github.com/SpanishForge/phrases-data, CC BY-SA 4.0) publishes 4,700 common
// Spanish words with a level (A1 to B2) and one to four short English meanings. Its levels and
// meanings were written by AI models and checked by a second company's model. Before it was chosen
// here, all 4,700 entries were read through and compared with Wiktionary and with three lists made by
// people; docs/HOW_IT_WORKS.md says how that went. Its levels and meanings are kept as they are.
// What this file changes, and nothing else:
//
//   1. A noun gets its article (gato -> el gato), as nouns have elsewhere in this app; not the months.
//   2. A verb and its -se form are one card (dormir and dormirse), with what -se adds in the meaning.
//   3. Two words that happen to be spelled the same are two cards: el cura (priest), la cura (cure).
//   4. A word marked as American is kept apart, so that it only appears if you want it (Settings).
//   5. Questions get their question marks, and one spelling mistake in an English meaning is corrected.
//
// The file is somebody else's data, so nothing in it is trusted: an entry that is not shaped like a
// word is skipped, and so is any field that is not what it should be.
import { fileFromZip } from './zip.js';
import { putArticle } from './dictionary.js';
import { cardKey, hasWord, tidySpanish } from '../public/shared/spanish.js';
import { tidyLine } from '../public/shared/tidy.js';

export const LEVELS = ['A1', 'A2', 'B1', 'B2'];
const MAX_FILE = 60e6;    // bytes, unpacked: six times what the file is today
const MAX_ENTRIES = 50000;

// ---------- what is corrected by hand ----------
// One spelling, two words: each becomes a card of its own, with these meanings. In the source they
// share one entry, under one gender, so the card would say "el cura: priest; cure".
export const TWO_WORDS = {
  mañana: [['mañana', 'tomorrow'], ['la mañana', 'morning']],
  policía: [['el policía', 'police officer'], ['la policía', 'the police']],
  hecho: [['hecho', 'done; made'], ['el hecho', 'fact; deed; event']],
  público: [['público', 'public'], ['el público', 'audience; public']],
  orden: [['el orden', 'order (tidiness, sequence)'], ['la orden', 'order (a command)']],
  frente: [['la frente', 'forehead'], ['el frente', 'front']],
  cura: [['el cura', 'priest'], ['la cura', 'cure; treatment']],
  guía: [['el guía', 'guide (a person)'], ['la guía', 'guidebook; guide']],
  capital: [['la capital', 'capital city'], ['el capital', 'capital (money)']],
  corte: [['el corte', 'cut'], ['la corte', 'court (of law, of a king)']],
  coma: [['la coma', 'comma'], ['el coma', 'coma']],
  cometa: [['el cometa', 'comet'], ['la cometa', 'kite']],
};
const ENGLISH_FIXES = { 'to envelope': 'to envelop' };
// Nouns that only exist in the plural here; the source gives a gender but not that.
const PLURAL = new Set(['vacaciones', 'gafas', 'finanzas', 'cosquillas', 'sesos', 'antepasados']);
// The months are said without an article: abril, never el abril.
const MONTHS = new Set(['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']);
// American words the source does not mark as such, with what Spain says.
const AMERICAN = { lindo: 'bonito', acá: 'aquí', nomás: 'solo', halar: 'tirar de' };
// Verbs only used with -se, although the source also lists them without.
const ONLY_SE = new Set(['suicidarse']);

// ---------- reading the file ----------
const shortText = (v, max) => (typeof v === 'string' && v.length <= max ? tidyLine(v) : '');

/** One entry of the file in our own shape, or null if it is not shaped like a word. */
function readEntry(e) {
  const word = tidySpanish(shortText(e?.spanishText, 60));
  const meanings = [e?.englishText, ...(Array.isArray(e?.englishVariants) ? e.englishVariants : [])]
    .map((m) => shortText(m, 100)).filter(Boolean).slice(0, 4).map((m) => ENGLISH_FIXES[m] ?? m);
  if (!hasWord(word) || !/^[\p{L}\p{M} '’.,¿?¡!-]+$/u.test(word) || !meanings.length || !LEVELS.includes(e.cefr)) return null;
  const inSpain = (Array.isArray(e.regionalVariants) ? e.regionalVariants : [])
    .filter((v) => v?.region === 'spain').map((v) => shortText(v.text, 60)).filter(Boolean);
  return {
    word, meanings, level: e.cefr,
    noun: e.partOfSpeech === 'noun', phrase: e.partOfSpeech === 'phrase', gender: e.gender === 'f' ? 'f' : 'm', // 'mf' (el or la estudiante) goes with el
    rank: Number.isFinite(e.frequencyRank) ? e.frequencyRank : null,  // 1 = the most common word; the phrases have none
    inSpain: inSpain.join(', ') || (Object.hasOwn(AMERICAN, word) ? AMERICAN[word] : ''), // set: this is an American word, and Spain says that
  };
}

/** "cómo estás" -> "¿Cómo estás?": the source writes its question phrases bare. */
const asQuestion = (phrase) => (/^(por |para )?(qué|cómo|cuánto|dónde) ?/.test(phrase) ? `¿${phrase[0].toUpperCase()}${phrase.slice(1)}?` : phrase);

/**
 * Joins each verb with its -se form: { dormir, dormirse } -> dormir "to sleep; (with -se) to fall asleep".
 * The card is written as the one taught first (levantarse is A1, levantar A2), so a beginner meets the
 * useful form. Only meanings the first one does not already have are added, two at most. The other
 * form is described in brackets instead of being written out, because the English side is also a
 * question ("to sleep; dormirse: …" would give the answer away), and what is in brackets is ignored
 * when you type your answer.
 */
function joinSeVerbs(entries) {
  for (const se of [...entries.values()]) {
    const plain = se.word.endsWith('rse') && entries.get(se.word.slice(0, -2));
    if (!plain) continue;
    const seFirst = ONLY_SE.has(se.word) || (Boolean(se.inSpain) === Boolean(plain.inSpain)
      ? LEVELS.indexOf(se.level) < LEVELS.indexOf(plain.level) : Boolean(plain.inSpain)); // a word of Spain goes before an American one
    const [first, other] = seFirst ? [se, plain] : [plain, se];
    const more = ONLY_SE.has(se.word) ? [] : other.meanings.filter((m) => !first.meanings.includes(m)).slice(0, 2);
    if (more.length) more[0] = `(${seFirst ? 'without' : 'with'} -se) ${more[0]}`;
    first.meanings = [...first.meanings, ...more];
    first.rank = Math.min(first.rank ?? Infinity, other.rank ?? Infinity);
    if (first.rank === Infinity) first.rank = null;
    entries.delete(other.word);
  }
}

/** The cards one entry makes: usually one, two for a spelling that is two words. */
function cardsOf(e) {
  const card = (spanish, english, also = '') => ({
    key: cardKey(spanish), also, spanish, english,
    notes: e.inSpain ? `More usual in Latin America. In Spain: ${e.inSpain}.` : '', american: Boolean(e.inSpain),
  });
  if (Object.hasOwn(TWO_WORDS, e.word)) return TWO_WORDS[e.word].map(([spanish, english]) => card(spanish, english));
  const english = e.meanings.join('; ');
  // `also`: a card you made as "gato", without its article, is the same word
  if (e.noun) {
    const withArticle = putArticle(e.word, e.gender, PLURAL.has(e.word));
    return [MONTHS.has(e.word) ? card(e.word, english, cardKey(withArticle)) : card(withArticle, english, cardKey(e.word))];
  }
  return [card(e.phrase ? asQuestion(e.word) : e.word, english)];
}

/** Most common first. The phrases have no rank, so they are spread evenly between the words: each arrives in its turn. */
function inOrder(entries) {
  const ranked = entries.filter((e) => e.rank != null).sort((a, b) => a.rank - b.rank), rest = entries.filter((e) => e.rank == null);
  const place = new Map([...ranked.map((e, i) => [e, i]), ...rest.map((e, i) => [e, (i + 1) * ranked.length / (rest.length + 1) - 0.5])]);
  return [...entries].sort((a, b) => place.get(a) - place.get(b));
}

/**
 * The words of one level, in the order they should be learned:
 * [{ key, also, spanish, english, notes, american }]. `zip` is the downloaded file.
 * Throws an Error if it is not SpanishForge's file, or holds no words of that level.
 */
export function readLevel(zip, level) {
  const data = JSON.parse(fileFromZip(zip, 'phrases.json', MAX_FILE).toString('utf8'));
  if (!Array.isArray(data) || data.length > MAX_ENTRIES) throw new Error('phrases.json is not a list of words');
  const entries = new Map(); // word -> entry; a word listed twice counts once, as first written
  for (const raw of data) {
    const e = readEntry(raw);
    if (e && !entries.has(e.word)) entries.set(e.word, e);
  }
  joinSeVerbs(entries); // before choosing the level, because the two forms are often in different ones
  const words = new Map();
  for (const w of inOrder([...entries.values()].filter((e) => e.level === level)).flatMap(cardsOf)) if (!words.has(w.key)) words.set(w.key, w);
  if (!words.size) throw new Error(`no words of level ${level}`);
  return [...words.values()];
}
