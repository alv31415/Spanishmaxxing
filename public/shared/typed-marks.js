// What was wrong in a typed answer? checkTyped() (spanish.js) says whether it was right; this file
// says where it went wrong, letter by letter, so the page can show it beside the answer.
// Text in, pieces out: nothing here touches the page.
import { align } from './align.js';
import { KEY_WORD, plain, checkTyped, englishAnswers } from './spanish.js';

const LONGEST = 500; // letters. The work grows with (typed × answer), and nobody types a longer answer than this.
const LONGEST_JOINED = 40; // letters. A longer "word" is not searched for forgotten spaces, which is much more work than marking it.

// A missing accent is a smaller mistake than a wrong letter, so it costs less.
const letterPrice = (x, y) => (x === y ? 0 : plain(x) === plain(y) ? 1 : 2);
const SKIP = 2; // one letter too many, or one missing

/** What the marks look like on the page (style.css draws them), for whoever wonders: on the Review page and on Help. */
export const MARKS_EXPLAINED = 'Crossed-out letters are wrong or extra, a dotted line means the wrong accent, and _ is a missing letter or space.';

/** Two words side by side: the steps between their letters, and how different they are, from 0 (the same) to 1. */
function compareWords(typed, word) {
  const a = [...typed.toLowerCase()], b = [...word.toLowerCase()];
  const steps = align(a, b, letterPrice, SKIP);
  const price = steps.reduce((sum, [i, j]) => sum + (i == null || j == null ? SKIP : letterPrice(a[i], b[j])), 0);
  return { steps, apart: price / (2 * Math.max(a.length, b.length)) }; // 2 for every letter would be: nothing right
}

/** Collects pieces, joining neighbours that have the same mark. */
function collector() {
  const pieces = [];
  return { pieces, push(text, mark) {
    if (!text) return;
    if (pieces.length && pieces.at(-1).mark === mark) pieces.at(-1).text += text; else pieces.push({ text, mark });
  } };
}

/**
 * Finds the spaces you forgot: "tengohambre", when the answer has tengo and hambre next to each other,
 * becomes the two words tengo + hambre, the second one marked `joined`. Without this the whole of it would count
 * as another word. Each typed word is compared with every run of neighbouring answer words written as one, and is
 * cut only when it is nearly the same as that run (at most a quarter different), and closer to it than to any single word.
 *   given   [{ text, index }]: the typed words, and where each begins
 */
function cutJoined(given, wanted) {
  return given.flatMap((g) => {
    const length = [...g.text].length;
    if (length > LONGEST_JOINED) return [g];
    const single = Math.min(...wanted.map((w) => compareWords(g.text, w).apart));
    let best = { apart: 1 };
    for (let from = 0; from < wanted.length; from++) for (let to = from + 2; to <= wanted.length; to++) {
      const run = wanted.slice(from, to), joined = run.join('');
      if (joined.length < length * 0.75) continue;  // too short to be nearly the same; a longer run may be
      if (joined.length * 0.75 > length) break;     // too long, and longer runs even more so
      const { steps, apart } = compareWords(g.text, joined);
      if (apart <= 0.25 && apart < single && apart < best.apart) best = { apart, run, steps };
    }
    if (!best.run) return [g];
    // The cuts: where the letters you typed pass from one word of the run into the next.
    const letters = [...g.text], pieces = [];
    let begin = 0, end = 0;
    for (const word of best.run) {
      end += [...word].length;
      const next = best.steps.find(([i, j]) => i != null && j != null && j >= end)?.[0] ?? letters.length;
      if (next > begin) pieces.push({ text: letters.slice(begin, next).join(''), index: g.index + letters.slice(0, begin).join('').length, joined: begin > 0 });
      begin = Math.max(begin, next);
    }
    return pieces;
  });
}

/**
 * Marks one typed text against the one it should have been. Words are paired up first and only then
 * compared by letter: comparing the letters of a whole sentence at once would match an a here with
 * an a three words further on.
 */
function markText(typed, answer, word) {
  const wanted = answer.match(word) || [];
  const given = cutJoined([...typed.matchAll(word)].map((m) => ({ text: m[0], index: m.index })), wanted);
  const seen = new Map(); // each pair of words is looked at several times but worked out once
  const compare = (g, w) => {
    const key = g.text + ' ' + w;
    if (!seen.has(key)) seen.set(key, compareWords(g.text, w));
    return seen.get(key);
  };
  // More than half of it different is another word altogether: marking the letters they happen to share would only confuse.
  const other = (g, w) => compare(g, w).apart > 0.5;
  const steps = align(given, wanted, (g, w) => compare(g, w).apart, 0.6);
  // Nothing in common with the answer: all of it is wrong, and a row of gaps would say no more than that.
  if (!steps.some(([g, w]) => g != null && w != null && !other(given[g], wanted[w]))) return [{ text: typed, mark: 'wrong' }];

  const { pieces, push } = collector();
  let at = 0, gap = false; // how far into `typed` we are, and whether the last thing written was a missing word
  for (const [g, w] of steps) {
    if (g == null) { // a word that was not typed
      if (pieces.length) push(' ', null);
      push('_'.repeat([...wanted[w]].length), 'missing');
      gap = true;
      continue;
    }
    const between = typed.slice(at, given[g].index); // the spaces and punctuation before this word
    if (given[g].joined && !gap) push('_', 'missing'); // the forgotten space
    push(gap && !/^\s/.test(between) ? ' ' + between : between, null);
    gap = false;
    at = given[g].index + given[g].text.length;
    if (w == null || other(given[g], wanted[w])) { push(given[g].text, 'wrong'); continue; }
    const letters = [...given[g].text], right = [...wanted[w].toLowerCase()];
    for (const [i, j] of compare(given[g], wanted[w]).steps) {
      if (i == null) push('_', 'missing');
      else push(letters[i], j == null ? 'wrong' : ['ok', 'accent', 'wrong'][letterPrice(letters[i].toLowerCase(), right[j])]);
    }
  }
  push(typed.slice(at), null);
  return pieces;
}

/**
 * A typed answer cut into pieces, each marked against the card:  [{ text, mark }]
 *   'ok'       right
 *   'accent'   the right letter, with its accent (or the ~ of ñ) missing, wrong or not needed
 *   'wrong'    not in the answer
 *   'missing'  "_", put in where a letter or a space was left out
 *   null       spaces and punctuation, which are never marked
 *
 * "pero" for "perro" -> per _ o;  "la cancion" for "la canción" -> the o is marked 'accent'.
 */
export function compareTyped(typed, card, direction = 'en2es') {
  typed = String(typed ?? '').normalize('NFC').trim();
  const verdict = checkTyped(typed, card, direction);
  if (!verdict) return [];
  if (verdict === 'ok') return [{ text: typed, mark: 'ok' }];
  if (direction !== 'es2en') {
    const answer = card.spanish.normalize('NFC');
    return typed.length > LONGEST || answer.length > LONGEST ? [{ text: typed, mark: null }] : markText(typed, answer, KEY_WORD); // numbers are part of the answer, as they are part of the card
  }
  if (typed.length > LONGEST || card.english.length > LONGEST) return [{ text: typed, mark: null }];

  // English: a card may allow several answers and you may have given several. Each of yours is
  // compared with the answer it is most like. A leading to / the / a is ignored, as in checkTyped().
  const answers = englishAnswers(card.english), englishWord = /[\p{L}\p{N}']+/gu;
  const { pieces, push } = collector();
  for (const part of typed.split(/([;,/])/)) {
    const [given] = englishAnswers(part);
    if (!given) push(part, null);
    else if (answers.includes(given)) push(part, 'ok');
    else {
      const start = /^\s*(?:(?:to|the|an?)\s+(?=\S))?/i.exec(part)[0];
      const byLikeness = answers.map((answer) => ({ answer, apart: compareWords(given, answer).apart })).sort((x, y) => x.apart - y.apart);
      push(start, null);
      for (const p of markText(part.slice(start.length), byLikeness[0]?.answer ?? '', englishWord)) push(p.text, p.mark);
    }
  }
  return pieces;
}
