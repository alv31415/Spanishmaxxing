// Letters that are not said the way an English speaker would read them: the h of hola, the ll of calle.
// Spanish spelling is regular enough that the letters alone decide, so no dictionary is needed.
// The sounds are those of Spain, as in the rest of the app; where Latin America differs, the note says so.
// Only surprises are listed: b, f, m or ch are said as in English and get no note.
import { WORD } from './spanish.js';

/**
 * Each rule: [the letters as shown, where they occur, how they are said].
 * The order is the order of the notes when a word has several at the same place.
 */
const RULES = [
  ['hue', /^hue/, 'the h is silent, and hue starts like “we” in “wet”'],
  ['h', /(?<!c)h(?!ue)|(?<=.)hue/, 'silent'],
  ['ll', /ll/, 'like y in “yes”'],
  ['ñ', /ñ/, 'like ny in “canyon”'],
  ['j', /j/, 'a throaty h, like ch in Scottish “loch”; softer in much of Latin America'],
  ['ge, gi', /g[eiéí]/, 'before e or i, g is a throaty h, the same sound as j'],
  ['gue, gui', /gu[eiéí]/, 'the u is silent; it keeps the g hard, as in “get”'],
  ['güe, güi', /gü[eiéí]/, 'the two dots mean the u is said: “gweh”, “gwee”'],
  ['que, qui', /qu[eiéí]/, 'the u is silent; qu is just k'],
  ['ce, ci', /c[eiéí]/, 'before e or i, c is like th in “think”; in Latin America, like s'],
  ['z', /z/, 'like th in “think”; in Latin America, like s'],
  ['v', /v/, 'the same sound as b'],
  ['rr', /rr/, 'rolled: the tongue taps several times'],
  ['r', /^r|(?<=[nls]|^sub)r/, 'rolled here, like rr'],
  ['d', /(?<=[aeiouáéíóú])d(?=[aeiouáéíóú])/, 'between vowels, soft, like th in “this”'],
  ['d', /(?<=[aeiouáéíóú])d$/, 'at the end, very soft, often barely heard'],
  ['x', /^x/, 'at the start of a word, like s'],
  ['x', /(?<=^m[eé])x(?=ic)|(?<=^oa)x(?=a[cq])|(?<=^te)x(?=a[sn])/, 'here said like j, an old spelling'],
  ['ps', /^ps/, 'the p is silent'],
  ['y', /^y$/, 'on its own, like ee in “see”'],
];
// Borrowed words keep some of their own sounds (pizza, jazz, hockey), so the rules would mislead.
// Most give themselves away by letters Spanish does not use; the common ones that do not are listed.
const FOREIGN_LETTERS = /[kw]|bb|dd|ff|gg|mm|pp|ss|tt|zz|th|ll(?![aeiouáéíóú])|(?<!^de)sh/;
const BORROWED = new Set(('hámster hamster hit hits hot hub holding jeans jeep jumbo ninja major manager target burger bagel beige bridge vintage collage '
  + 'gadget grunge ginseng boogie piercing performance nice center quiz crazy ballet collie rally lolly bully rolling braille rave voyeur zoom').split(' '));

/** The surprising letters of one word, in the order they are met: [{ letters, how }] */
export function letterNotes(word) {
  const w = String(word ?? '').normalize('NFC').toLowerCase();
  if (FOREIGN_LETTERS.test(w) || BORROWED.has(w)) return [];
  return RULES.map(([letters, where, how]) => ({ letters, how, at: w.search(where) })).filter((n) => n.at >= 0)
    .sort((a, b) => a.at - b.at).map(({ letters, how }) => ({ letters, how }));
}

/**
 * Do two texts sound the same in the Spanish of Spain, however they are written (vaca / baca, hecho / echo,
 * a ver / haber)? A listening card cannot tell such a pair apart, so the check of what you typed asks this.
 * Each word is respelled with one letter per sound, and the results are compared. (ll and y are not quite the
 * same sound everywhere in Spain, but they are for most speakers, and for the voice of the app.)
 */
export function sameSound(a, b) {
  const sound = (text) => (String(text ?? '').normalize('NFC').toLowerCase().match(WORD) || []).map((word) => word
    .replace(/(?<!c)h/g, '')               // silent, except in ch
    .replace(/v/g, 'b').replace(/ll/g, 'y')
    .replace(/c(?=[eiéí])/g, 'z').replace(/qu(?=[eiéí])/g, 'k').replace(/c(?!h)/g, 'k')
    .replace(/g(?=[eiéí])/g, 'j').replace(/gu(?=[eiéí])/g, 'g').replace(/ü/g, 'u')).join(''); // joined: no gap is heard between words
  return sound(a) !== '' && sound(a) === sound(b);
}

/** The letter notes of a whole text, each rule once, with the words it applies to: [{ letters, how, words }] */
export function textLetterNotes(text) {
  const found = new Map();
  for (const word of new Set((String(text ?? '').normalize('NFC').toLowerCase().match(WORD) || []))) {
    for (const n of letterNotes(word)) {
      if (!found.has(n.how)) found.set(n.how, { ...n, words: [] });
      found.get(n.how).words.push(word);
    }
  }
  return [...found.values()];
}
