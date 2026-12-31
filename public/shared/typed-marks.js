// What was wrong in a typed answer? checkTyped() (spanish.js) says whether it was right; this file
// says where it went wrong, letter by letter, so the page can show it beside the answer.
// Text in, pieces out: nothing here touches the page.
import { WORD, plain, checkTyped, englishAnswers } from './spanish.js';

const LONGEST = 500; // letters. The work grows with (typed × answer), and nobody types a longer answer than this.

/**
 * The cheapest way to turn one list into another, as steps [i, j]:
 *   [2, 3]     item 2 of `a` stands where item 3 of `b` belongs
 *   [2, null]  item 2 of `a` is one too many
 *   [null, 3]  item 3 of `b` is missing
 * `swap(x, y)` is the price of x standing in for y (0: they are the same); `skip` that of one too many or one missing.
 *
 * How: cost[i][j] is the lowest price for what is left from item i of `a` and item j of `b` on. The
 * table is filled from the end, where nothing is left and the price is 0, so each box only needs its
 * neighbours. Then walk from the start, always taking a step that keeps to the lowest price.
 */
function align(a, b, swap, skip) {
  const cost = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = a.length; i >= 0; i--) for (let j = b.length; j >= 0; j--) {
    if (i === a.length) cost[i][j] = (b.length - j) * skip;
    else if (j === b.length) cost[i][j] = (a.length - i) * skip;
    else cost[i][j] = Math.min(swap(a[i], b[j]) + cost[i + 1][j + 1], skip + cost[i + 1][j], skip + cost[i][j + 1]);
  }
  const steps = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && cost[i][j] === swap(a[i], b[j]) + cost[i + 1][j + 1]) steps.push([i++, j++]);
    else if (i < a.length && cost[i][j] === skip + cost[i + 1][j]) steps.push([i++, null]);
    else steps.push([null, j++]);
  }
  return { steps, price: cost[0][0] };
}

// A missing accent is a smaller mistake than a wrong letter, so it costs less.
const letterPrice = (x, y) => (x === y ? 0 : plain(x) === plain(y) ? 1 : 2);

/** Two words side by side: the steps between their letters, and how different they are, from 0 (the same) to 1. */
function compareWords(typed, word) {
  const { steps, price } = align([...typed.toLowerCase()], [...word.toLowerCase()], letterPrice, 2);
  return { steps, apart: price / (2 * Math.max([...typed].length, [...word].length)) };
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
 * Marks one typed text against the one it should have been. Words are paired up first and only then
 * compared by letter: comparing the letters of a whole sentence at once would match an a here with
 * an a three words further on.
 */
function markText(typed, answer, word) {
  const given = [...typed.matchAll(word)], wanted = answer.match(word) || [];
  const seen = new Map(); // each pair of words is looked at several times but worked out once
  const compare = (g, w) => {
    const key = g[0] + ' ' + w;
    if (!seen.has(key)) seen.set(key, compareWords(g[0], w));
    return seen.get(key);
  };
  // More than half of it different is another word altogether: marking the letters they happen to share would only confuse.
  const other = (g, w) => compare(g, w).apart > 0.5;
  const { steps } = align(given, wanted, (g, w) => compare(g, w).apart, 0.6);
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
    push(gap && !/^\s/.test(between) ? ' ' + between : between, null);
    gap = false;
    at = given[g].index + given[g][0].length;
    if (w == null || other(given[g], wanted[w])) { push(given[g][0], 'wrong'); continue; }
    const letters = [...given[g][0]], right = [...wanted[w].toLowerCase()];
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
 *   'missing'  "_", put in where a letter was left out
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
    return typed.length > LONGEST || answer.length > LONGEST ? [{ text: typed, mark: null }] : markText(typed, answer, WORD);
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
