// Spanish text helpers: syllables, stress, "is this the same card?", and checking a typed answer.
// The page and the server both use this file (a browser can only load files inside public/, so
// shared code lives here). Nothing in it touches the page or the database: text in, answers out.
import { tidyWord, visible } from './tidy.js';

/** A run of letters, i.e. a word. Accents and ñ count as letters. */
export const WORD = /\p{L}+/gu;
export const hasWord = (s) => /\p{L}/u.test(String(s ?? ''));
/**
 * Spanish as it is stored and compared: one line without invisible characters (tidy.js), and é as one
 * character, because some programs write it as e followed by an accent.
 */
export const tidySpanish = (s) => tidyWord(s).normalize('NFC');
/** The words of a text in lower case: "¿Qué tal?" -> ["qué", "tal"] */
export const wordsOf = (s) => (tidySpanish(s).toLowerCase().match(WORD) || []);

/**
 * A word as a card's key counts it: a run of letters and digits. WORD above is letters only, for what is about
 * the language itself (syllables, the dictionary).
 * A plus or a hash belongs to the word when it comes straight after a letter of our alphabet or a digit: C, C++
 * and C# are three different things, and so are A and A+. Anywhere else they are punctuation, as before:
 * "#hola" is "hola", and "2 + 2" is "2 2". `(?<=…)` looks back at the character before without taking it.
 */
export const KEY_WORD = /[\p{L}\p{N}]+(?:(?<=[\p{Script=Latin}\p{N}])[+#]+)?/gu;
/** The words of a text as a card's key counts them, in lower case: "Tengo 3 gatos." -> ["tengo", "3", "gatos"] */
const keyWords = (s) => (tidySpanish(s).toLowerCase().match(KEY_WORD) || []);
/**
 * What makes a card "the same card": its words and numbers, ignoring capitals and punctuation. Accents count,
 * because si (if) and sí (yes) are different words. So do articles: el cura (priest), la cura (cure). So
 * do digits: "tengo 3 gatos" is not "tengo 5 gatos". And so do a plus or a hash at the end of a word: "C++" is
 * not "C" (see KEY_WORD). Text without any letter has no key ('').
 */
export const cardKey = (s) => (hasWord(s) ? keyWords(s).join(' ') : '');

/** Letters only, no accents: "Mañana" -> "manana". For searching, and for spotting accent mistakes. */
export const plain = (s) => visible(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const ARTICLES = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas']);
export const isArticle = (w) => ARTICLES.has(String(w ?? '').toLowerCase());
/** "el gato" -> "gato"; anything that is not article + one word is returned as its key. */
export function bareWord(s) {
  const words = keyWords(s);
  return words.length === 2 && ARTICLES.has(words[0]) ? words[1] : words.join(' ');
}

/**
 * What a card is about: its words, with a leading article apart. "el gato" -> { article: 'el', words: ['gato'] }
 * What stands in brackets or after a slash is left out: in "guapo/a" and "(yo) creo" the first form is enough.
 */
export function cardWords(s) {
  const words = wordsOf(String(s ?? '').replace(/\([^)]*\)/g, ' ').replace(/\s*\/\s*[\p{L}-]+/gu, ' '));
  return words.length > 1 && isArticle(words[0]) ? { article: words[0], words: words.slice(1) } : { article: '', words };
}

const WORDS_MAX = 4;
/**
 * Is this card a sentence, and not a word or a short phrase? Then the AI is not asked for example sentences:
 * one that holds your whole sentence would teach little. The page uses this to leave the button out, and
 * lib/examples.js to refuse the request.
 */
export const isSentence = (s) => cardWords(s).words.length > WORDS_MAX;

// ---------- syllables ----------
const VOWEL = /[aeiouáéíóúü]/;
const STRONG = /[aeoáéó]/;
const ACCENTED = /[áéíóú]/;
const ACCENTED_WEAK = /[íú]/;
// Consonant pairs that start a syllable together: ha-blar, li-bro, o-cho, ca-lle, pe-rro.
const ONSET_PAIR = /^(?:[pbcgf][lr]|[td]r|ch|ll|rr|tl)$/;

/** Do these two neighbouring vowels belong to different syllables (hiatus)?  le-er, pa-ís; but bue-no, ciu-dad */
const splits = (a, b) => (STRONG.test(a) && STRONG.test(b)) || ACCENTED_WEAK.test(a) && STRONG.test(b)
  || STRONG.test(a) && ACCENTED_WEAK.test(b) || a === b;

/**
 * Splits one word into syllables, keeping its capitals: "Miércoles" -> ["Miér", "co", "les"].
 * Joining the result always gives the word back.
 */
export function syllables(word) {
  const w = word.normalize('NFC');
  const low = w.toLowerCase();
  // Mark every letter as vowel (V) or consonant (C). Three letters need care:
  //   u is silent in que/qui/gue/gui, so it belongs to the consonant before it;
  //   y is a vowel at the end of a word or before a consonant (rey, y), otherwise a consonant (ma-yo).
  const kind = [...low].map((c, i) => {
    if (c === 'u' && ((low[i - 1] === 'q') || (low[i - 1] === 'g' && /[eiéí]/.test(low[i + 1] || '')))) return 'C';
    if (c === 'y') return i === low.length - 1 || !VOWEL.test(low[i + 1]) ? 'V' : 'C';
    return VOWEL.test(c) ? 'V' : 'C';
  });
  const weakY = (c) => (c === 'y' ? 'i' : c);

  // 1. Group vowels into nuclei: [start, end) positions, one per syllable.
  const nuclei = [];
  for (let i = 0; i < low.length; i++) {
    if (kind[i] !== 'V') continue;
    const last = nuclei.at(-1);
    // An h between vowels is silent and does not separate them: ahi-ja-do, but bú-ho (accented u splits).
    const touching = last && (last[1] === i || (last[1] === i - 1 && low[i - 1] === 'h'));
    // An i or u between two vowels starts its own syllable, like a consonant: pa-ra-no-ia, ca-ca-hua-te.
    const gliding = touching && /[iu]/.test(low[i]) && STRONG.test(low[i + 1] || '') && kind[i - 1] === 'V'
      ? STRONG.test(low[last[1] - 1]) : touching && low[i - 1] === 'h' && /[iu]/.test(low[i]) && VOWEL.test(low[i + 1] || '');
    const joined = touching && !gliding && !splits(weakY(low[last[1] - 1]), weakY(low[i]))
      && !(last[1] === i - 1 && STRONG.test(low[last[1] - 1]) && STRONG.test(low[i]));
    if (joined) last[1] = i + 1; else nuclei.push([i, i + 1]);
  }
  if (nuclei.length < 2) return [w];

  // 2. Share out the consonants between two nuclei: as few as possible go to the left.
  const cuts = [];
  for (let n = 1; n < nuclei.length; n++) {
    const from = nuclei[n - 1][1], to = nuclei[n][0];
    // treat qu and gu(e/i) as one consonant
    const units = [];
    for (let i = from; i < to; i++) {
      if (low[i] === 'u' && units.length) units.at(-1).end = i + 1;
      else units.push({ start: i, end: i + 1 });
    }
    let onset = units.length ? units.length - 1 : 0;
    const afterSub = n === 1 && low.startsWith('subr'); // sub-ra-yar: sub- keeps its b, so b and r do not join
    if (units.length > 1 && !afterSub && ONSET_PAIR.test(low.slice(units.at(-2).start, units.at(-1).end))) onset--;
    cuts.push(units.length ? units[onset].start : to);
  }
  return [0, ...cuts].map((start, i) => w.slice(start, cuts[i] ?? w.length));
}

// ---------- stress ----------
/** The four kinds of word, by how far the stressed syllable is from the end, with what to tell a learner. */
export const STRESS_KINDS = {
  aguda: 'stressed on the last syllable',
  llana: 'stressed on the second-to-last syllable',
  esdrujula: 'stressed on the third-to-last syllable',
  sobresdrujula: 'stressed before the third-to-last syllable',
};
export const STRESS_NAMES = { aguda: 'aguda', llana: 'llana', esdrujula: 'esdrújula', sobresdrujula: 'sobresdrújula' };

// Words in -mente that are not adverbs, without that ending: alimente (from alimentar), vehemente. They have one stress.
const NOT_ADVERBS = new Set(('ali argu ator autoali comparti comple condi contraargu cumpli decre desfrag desorna docu escar experi frag funda imple incre instru jura '
  + 'orna parla pavi preali puli reali regi regla reimple repavi retroali sacra salpi sedi sobreali subali suple turboali vehe incle depri diri oropi exi').split(' '));

/**
 * Where a word is stressed. Spanish spelling always tells: a written accent marks the syllable;
 * without one, words ending in a vowel, n or s stress the second-to-last syllable, others the last.
 * An n or s after another consonant does not count (ro-bots): such words stress the last syllable too.
 * Returns { parts, index, kind, secondary, rule }:
 *   index      which syllable is stressed (-1 for one-syllable words, where there is nothing to choose)
 *   kind       a key of STRESS_KINDS, or 'mono'
 *   secondary  adverbs in -mente keep the stress of the adjective too: RÁ-pi-da-MEN-te. Otherwise -1
 */
export function stress(word) {
  const parts = syllables(word);
  const low = word.normalize('NFC').toLowerCase();
  if (parts.length === 1) return { parts, index: -1, kind: 'mono', secondary: -1, rule: 'one syllable' };
  if (/[^m]mente$/.test(low) && parts.length > 3 && !NOT_ADVERBS.has(low.slice(0, -5))) {
    const base = stress(word.slice(0, -5));
    const secondary = base.index < 0 ? 0 : base.index;
    return { parts, index: parts.length - 2, kind: 'llana', secondary, rule: 'adverbs in -mente have two stresses: the adjective’s own, and men' };
  }
  let index = parts.findIndex((p) => ACCENTED.test(p.toLowerCase()));
  let rule = 'the written accent marks it';
  if (index < 0) {
    const twoConsonants = /[^aeiouáéíóúüy][ns]$/.test(low);
    const early = /[aeiouns]$/.test(low) && !twoConsonants;
    index = parts.length - (early ? 2 : 1);
    rule = early ? 'no accent, ends in a vowel, n or s' : `no accent, ends in ${twoConsonants ? 'two consonants' : low.at(-1)}`;
  }
  const fromEnd = parts.length - 1 - index;
  return { parts, index, kind: ['aguda', 'llana', 'esdrujula'][fromEnd] || 'sobresdrujula', secondary: -1, rule };
}

/** The part a word rhymes on: from its stressed vowel to the end. "semana" -> "ana", "mañana" -> "ana" */
export function rhyme(word) {
  const { parts, index } = stress(word.toLowerCase());
  const tail = parts.slice(Math.max(index, 0)).join('');
  const s = parts[Math.max(index, 0)];
  // start at the vowel that carries the stress: the accented one, else the strong one, else the last vowel
  const vowels = [...s].map((c, i) => [c, i]).filter(([c, i]) => /[aeiouáéíóúüy]/.test(c) && !(c === 'u' && /[qg]/.test(s[i - 1] || '') && /[eiéí]/.test(s[i + 1] || '')));
  const at = (vowels.find(([c]) => ACCENTED.test(c)) || vowels.find(([c]) => STRONG.test(c)) || vowels.at(-1) || [null, 0])[1];
  return plain(tail.slice(at).replaceAll('ñ', '1')).replaceAll('1', 'ñ');
}

// ---------- checking a typed answer ----------
/** The separate answers an English side allows: "to tire; to wear out (someone)" -> ["tire", "wear out"] */
export const englishAnswers = (s) => tidyWord(s).toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[;,/]/)
  .map((x) => x.replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(to|the|an?) (?=\S)/, '')).filter(Boolean);

/**
 * Marks a typed answer against a card.
 *   'ok'       right
 *   'accents'  right letters, but an accent or ñ is missing or misplaced
 *   'article'  right word, missing or wrong el / la
 *   'no'       wrong
 *   null       nothing was typed
 */
export function checkTyped(typed, { spanish, english }, direction = 'en2es') {
  if (!String(typed ?? '').trim()) return null;
  if (direction === 'es2en') {
    const right = new Set(englishAnswers(english));
    const whole = englishAnswers(english).join(' ');
    const given = englishAnswers(typed);
    return given.length && (given.every((g) => right.has(g)) || given.join(' ') === whole) ? 'ok' : 'no';
  }
  const a = cardKey(typed), b = cardKey(spanish);
  if (a === b) return 'ok';
  if (plain(a) === plain(b)) return 'accents';
  if (bareWord(typed) === bareWord(spanish)) return 'article';
  return 'no';
}
