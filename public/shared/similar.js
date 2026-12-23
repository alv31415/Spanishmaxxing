// Which words are easy to mix up? Pure functions: two words in, a verdict out.
// lib/similar.js decides which words to compare, and leaves out pairs that are forms of one word.
import { plain, rhyme, stress } from './spanish.js';

/** Fewest single-letter changes (add, drop, replace, swap neighbours) that turn a into b. */
export function distance(a, b) {
  const s = [...a], t = [...b];
  const d = Array.from({ length: s.length + 1 }, (_, i) => [i, ...Array(t.length).fill(0)]);
  for (let j = 1; j <= t.length; j++) d[0][j] = j;
  for (let i = 1; i <= s.length; i++) for (let j = 1; j <= t.length; j++) {
    const same = s[i - 1] === t[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + same);
    if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[s.length][t.length];
}

const letters = (s) => [...s].sort().join('');
// Endings thousands of words share. Rhyming on one of these is grammar, not a likeness worth pointing out.
const COMMON_ENDING = /^(?:ar|er|ir|ado|ido|ada|ida|ando|iendo|ente|on|or|ora|ad|oso|osa|able|ible|ismo|ista|ico|ica|ia|io|eria|ero|era|al|a|o|e|i|as|os|es|an|en|aba|aban|aste|iste|amos|emos|imos)$/;

/**
 * Are these two words easy to confuse? Returns { kind, why } or null.
 *   accent  differ only by an accent or ñ           si / sí, año / ano
 *   swap    the same letters in another order       cansado / casando
 *   near    one letter apart                        pero / perro, hombre / hambre
 *   rhyme   same length, same ending, similar feel  semana / mañana
 */
export function likeness(a, b) {
  a = a.normalize('NFC').toLowerCase(); b = b.normalize('NFC').toLowerCase();
  if (!a || !b || a === b || /\s/.test(a + b)) return null;
  const pa = plain(a), pb = plain(b);
  if (pa === pb) return { kind: 'accent', why: /ñ/.test(a) !== /ñ/.test(b) ? 'n and ñ are different letters' : 'only the accent is different' };
  const shortest = Math.min(pa.length, pb.length), longest = Math.max(pa.length, pb.length);
  if (longest - shortest > 2) return null;
  const d = distance(pa, pb);
  if (shortest >= 5 && letters(pa) === letters(pb) && d <= 2) return { kind: 'swap', why: 'the same letters in a different order' };
  if (d === 1 && shortest >= 4) return { kind: 'near', why: 'one letter apart' };
  if (d === 2 && shortest >= 8) return { kind: 'near', why: 'two letters apart' };
  const ending = rhyme(a);
  if (shortest >= 5 && ending === rhyme(b) && !COMMON_ENDING.test(ending)
    && stress(a).parts.length === stress(b).parts.length && d <= Math.ceil(longest / 2)) {
    return { kind: 'rhyme', why: `they rhyme (-${ending}) and have the same rhythm` };
  }
  return null;
}

/**
 * Which letters of `word` are not shared with `other`, as [text, differs] pieces, so the page can
 * point at them. Found with the longest run of letters the two have in common, in order.
 */
export function differences(word, other) {
  const s = [...word], t = [...other.toLowerCase()], low = [...word.toLowerCase()];
  const n = Array.from({ length: s.length + 1 }, () => Array(t.length + 1).fill(0));
  for (let i = s.length - 1; i >= 0; i--) for (let j = t.length - 1; j >= 0; j--) {
    n[i][j] = low[i] === t[j] ? n[i + 1][j + 1] + 1 : Math.max(n[i + 1][j], n[i][j + 1]);
  }
  const out = [];
  const push = (c, differs) => { if (out.at(-1)?.[1] === differs) out.at(-1)[0] += c; else out.push([c, differs]); };
  let i = 0, j = 0;
  while (i < s.length) {
    if (j < t.length && low[i] === t[j]) { push(s[i++], false); j++; }
    else if (j < t.length && n[i][j + 1] >= n[i + 1][j]) j++;
    else push(s[i++], true);
  }
  return out;
}
