// Cutting a block of Spanish text into lines to memorise. Pure functions, so the page can show
// the split as you type and the tests can check it without a browser.
import { hasWord } from './spanish.js';

// A sentence can end at one of these, plus any closing quote or bracket that follows it. Three
// things that look like an end are not one:
//   - what follows starts small: "¡Hola! dijo él", "etc. y más", "—¿Vienes? —preguntó Ana". So the next
//     sentence must open with a capital, a number, ¿ or ¡ (after any dash, quote or bracket);
//   - the full stop belongs to a short form: Sr. García, EE. UU., J. R. Jiménez;
//   - it follows the number of a list: "1. Primero".
const SENTENCE_END = /([.!?…]+["”»’')\]]*)\s+(?=[—–\-«“"‘'(\[\s]*[¿¡\p{Lu}\d])/gu;
const SHORT_FORM = /(?:^|[\s(«“"¿¡—–-])(?:sr|sra|srta|sres|dr|dra|d|dña|ud|uds|vd|vds|prof|profa|st|sta|sto|fr|av|avda|núm|nº|pág|págs|cap|vol|art|ee|p|\p{Lu})\.$/iu;
const LIST_NUMBER = /^\s*\d{1,3}\.$/;

/**
 * Puts each sentence on a line of its own: "Hola. ¿Qué tal?" -> "Hola.\n¿Qué tal?".
 * Line breaks already in the text are kept, so a poem pasted one verse per line stays that way.
 */
export function oneSentencePerLine(text) {
  return String(text ?? '').split('\n').flatMap((line) => {
    const out = [];
    let from = 0;
    for (const end of line.matchAll(SENTENCE_END)) {
      const sentence = line.slice(from, end.index + end[1].length); // the sentence with what closes it, without the space after
      if (SHORT_FORM.test(sentence) || LIST_NUMBER.test(sentence)) continue;
      out.push(sentence);
      from = end.index + end[0].length;
    }
    return [...out, line.slice(from)];
  }).map((line) => line.trim()).filter(Boolean).join('\n');
}

/** The lines of a text that can become cards: trimmed, and only those with a word in them ("***" is not one). */
export function linesOf(text) {
  return String(text ?? '').split('\n').map((line) => line.trim().replace(/\s+/g, ' ')).filter(hasWord);
}
