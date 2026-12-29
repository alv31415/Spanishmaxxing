// Spanish verbs: what the regular forms would be, and what kind of irregular a verb is.
// The real forms always come from the dictionary; the rules here only sort them into patterns, so
// that practising one verb of a pattern counts for the whole pattern. Pure functions.
import { plain } from './spanish.js';

export const TENSES = {
  present: 'Present', preterite: 'Preterite (finished past)', imperfect: 'Imperfect (ongoing past)', future: 'Future',
  conditional: 'Conditional (would)', subjunctive: 'Present subjunctive', 'subjunctive-past': 'Past subjunctive',
};
/** When each tense is used, in a line with an example, for the lesson that introduces a pattern. */
export const TENSE_USES = {
  present: 'What happens now, or usually: como is “I eat” and also “I am eating”.',
  preterite: 'Something finished in the past: ayer comí paella, “yesterday I ate paella”.',
  imperfect: 'What used to happen, or was going on: de niño comía mucho, “as a child I used to eat a lot”.',
  future: 'What will happen: mañana comeré en casa, “tomorrow I will eat at home”.',
  conditional: 'What would happen: comería más, pero no puedo, “I would eat more, but I can’t”.',
  subjunctive: 'After wishes, doubts, and things that have not happened yet: quiero que comas, “I want you to eat”.',
  'subjunctive-past': 'After past wishes, and after si for imagined things: si comiera más…, “if I ate more…”.',
};
/** Pairs of words that both translate as one English word: drilled by choosing between them in a sentence. */
export const CONTRASTS = { 'ser-estar': 'ser or estar?', 'por-para': 'por or para?' };
/** Everything the Practice page can drill, and what each is called in Settings. */
export const DRILLS = { ...TENSES, ...CONTRASTS };

export const PERSONS = ['yo', 'tú', 'él / ella / usted', 'nosotros', 'vosotros', 'ellos / ellas / ustedes'];

/**
 * The rows of a verb table ({ person, form, … }, in the order of PERSONS) as Latin America uses them:
 * several people are ustedes, never vosotros, and ustedes takes the form of ellos (ustedes hablan).
 */
export const latinAmericanRows = (rows) => rows.map((r, i) => (i === 4 ? { ...rows[5], person: 'ustedes', asked: false }
  : i === 5 ? { ...r, person: 'ellos / ellas' } : r));

const ENDINGS = {
  present: { ar: ['o', 'as', 'a', 'amos', 'áis', 'an'], er: ['o', 'es', 'e', 'emos', 'éis', 'en'], ir: ['o', 'es', 'e', 'imos', 'ís', 'en'] },
  preterite: { ar: ['é', 'aste', 'ó', 'amos', 'asteis', 'aron'], er: ['í', 'iste', 'ió', 'imos', 'isteis', 'ieron'] },
  imperfect: { ar: ['aba', 'abas', 'aba', 'ábamos', 'abais', 'aban'], er: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'] },
  future: ['é', 'ás', 'á', 'emos', 'éis', 'án'],
  conditional: ['ía', 'ías', 'ía', 'íamos', 'íais', 'ían'],
  subjunctive: { ar: ['e', 'es', 'e', 'emos', 'éis', 'en'], er: ['a', 'as', 'a', 'amos', 'áis', 'an'] },
  'subjunctive-past': { ar: ['ara', 'aras', 'ara', 'áramos', 'arais', 'aran'], er: ['iera', 'ieras', 'iera', 'iéramos', 'ierais', 'ieran'] },
};
export const verbClass = (verb) => plain(verb).slice(-2);

/** The six forms the verb would have if it were regular. */
export function regularForms(verb, tense) {
  const e = ENDINGS[tense];
  if (Array.isArray(e)) return e.map((x) => verb.slice(0, -2) + plain(verb.slice(-2)) + x); // oír -> oiré
  const cls = verbClass(verb);
  return (e[cls] || e.er).map((x) => verb.slice(0, -2) + x);
}

/** Labels and one-line rules for every pattern, in the order they are introduced. */
export const PATTERNS = {
  'regular-ar': ['regular -ar', 'Take off -ar and add the ending.'],
  'regular-er': ['regular -er', 'Take off -er and add the ending.'],
  'regular-ir': ['regular -ir', 'Take off -ir and add the ending.'],
  'regular-er-ir': ['regular -er and -ir', '-er and -ir verbs share these endings.'],
  regular: ['regular', 'The ending goes straight on the infinitive.'],
  yo: ['only yo is irregular', 'Only the yo form is unusual; the rest are regular.'],
  'e-ie': ['e → ie', 'The e becomes ie when it is stressed, so not in nosotros and vosotros.'],
  'o-ue': ['o → ue', 'The o becomes ue when it is stressed, so not in nosotros and vosotros.'],
  'e-i': ['e → i', 'The e becomes i when it is stressed, so not in nosotros and vosotros.'],
  stem: ['stem change', 'The stem changes when it is stressed, as in the present.'],
  'yo-stem': ['built on the yo form', 'Take the present yo form, drop the -o, add the ending: tengo → tenga.'],
  accent: ['written accent', 'The i or u takes a written accent, because the stress falls on it.'],
  spelling: ['spelling change', 'Only the spelling changes, to keep the sound: busqué, llegué, empecé, cojo.'],
  third: ['only the third persons change', 'e becomes i, or o becomes u, in él/ella and ellos/ellas only.'],
  y: ['i → y', 'Between two vowels the i is written y.'],
  strong: ['new stem, unstressed endings', 'A stem of its own with -e, -iste, -o, -imos, -isteis, -ieron and no written accents.'],
  'irregular-stem': ['shortened stem', 'Regular endings on an irregular stem.'],
  'from-preterite': ['built on the preterite', 'Take the ellos form of the preterite, drop -ron, add -ra: tuvieron → tuviera.'],
  mixed: ['irregular yo and stem change', 'The yo form is unusual, and the stem changes in the others.'],
  irregular: ['irregular', 'These few very common verbs have to be learned one by one.'],
};
export const PATTERN_ORDER = Object.keys(PATTERNS);

/**
 * stem + ending, spelled so that it keeps its sound: busc + é -> busqué, cog + o -> cojo, sigu + o -> sigo.
 * These changes are spelling rules, not irregularities.
 */
export function respell(stem, ending, cls) {
  const soft = /^[eéií]/.test(ending);
  const rules = cls === 'ar' ? (soft ? [[/gu$/, 'gü'], [/c$/, 'qu'], [/g$/, 'gu'], [/z$/, 'c']] : [])
    : (soft ? [] : [[/qu$/, 'c'], [/gu$/, 'g'], [/c$/, 'z'], [/g$/, 'j']]);
  const rule = rules.find(([end]) => end.test(stem));
  return (rule ? stem.replace(rule[0], rule[1]) : stem) + ending;
}

/** Which pattern a verb follows in a tense. `tables` is the verb's row from the dictionary. */
export function patternOf(verb, tense, tables) {
  const forms = tables[tense], reg = regularForms(verb, tense), cls = verbClass(verb);
  const off = [0, 1, 2, 3, 4, 5].filter((i) => forms[i] !== reg[i]);
  const er = cls === 'ar' ? 'ar' : 'er-ir';
  if (!off.length) {
    if (tense === 'future' || tense === 'conditional' || tense === 'subjunctive-past') return 'regular';
    return `regular-${tense === 'present' ? cls : er}`;
  }
  const stem = verb.slice(0, -2);
  const endings = ENDINGS[tense][cls] || ENDINGS[tense].er;
  const spellingOnly = !Array.isArray(ENDINGS[tense]) && forms.every((f, i) => f === respell(stem, endings[i], cls));
  const only = (...allowed) => off.every((i) => allowed.includes(i));
  const accentsOnly = off.every((i) => plain(forms[i]) === plain(reg[i]));
  if (spellingOnly) return 'spelling';
  const accented = accentsOnly && /[íú][aeo]/.test(forms[2]); // envía, continúa; not dé, which only looks accented
  if (tense === 'present') {
    for (const [key, from, to] of [['e-ie', 'e', 'ie'], ['o-ue', 'o', 'ue'], ['o-ue', 'u', 'ue'], ['e-i', 'e', 'i']]) {
      const at = stem.lastIndexOf(from);
      if (at < 0) continue;
      const changed = stem.slice(0, at) + to + stem.slice(at + 1);
      if (plain(forms[1]) !== changed + (cls === 'ar' ? 'as' : 'es')) continue;
      return forms[0] === respell(changed, 'o', cls) ? key : 'mixed';
    }
    if (accented) return 'accent';
    if (only(0, 4) && plain(forms[4]) === plain(reg[4])) return 'yo';
    return /y/.test(forms[1]) && !/y/.test(verb) && !/y/.test(forms[3]) && verb !== 'oír' ? 'y' : 'irregular';
  }
  if (tense === 'preterite') {
    if (/y/.test(forms[2]) && !/y/.test(verb)) return 'y';
    if (/[^ií]e$/.test(forms[0]) && /[^i]o$/.test(forms[2])) return 'strong';
    if (only(2, 5) && !accentsOnly) return 'third';
    return 'irregular';
  }
  if (tense === 'imperfect') return accentsOnly ? 'regular-er-ir' : 'irregular';
  if (tense === 'future' || tense === 'conditional') return accentsOnly ? 'regular' : 'irregular-stem';
  if (tense === 'subjunctive') {
    if (accented || /[íú]e$/.test(forms[2]) && accentsOnly) return 'accent';
    const yo = tables.present[0];
    const onYo = yo.endsWith('o') && forms.every((f, i) => plain(f) === plain(yo.slice(0, -1) + ENDINGS.subjunctive[cls === 'ar' ? 'ar' : 'er'][i]));
    if (onYo) return 'yo-stem';
    return yo.endsWith('o') && forms[1] === respell(yo.slice(0, -1), cls === 'ar' ? 'es' : 'as', cls) ? 'stem' : 'irregular';
  }
  return 'from-preterite';
}

/** Checks a typed verb form: 'ok', 'accents' (right letters, wrong accent), 'no', or null when empty. */
export function checkForm(typed, answer) {
  // a subject in front is fine ("yo tengo"), and so is the -se twin of the past subjunctive (tuviese = tuviera)
  const tidy = (s) => String(s ?? '').normalize('NFC').toLowerCase().trim().replace(/[¡!¿?.,]/g, '')
    .replace(/^(yo|tú|él|ella|usted|nosotros|nosotras|vosotros|vosotras|ellos|ellas|ustedes)\s+/, '').trim();
  const t = tidy(typed);
  if (!t) return null;
  const twin = /r(a|as|amos|ais|an)$/.test(answer) ? answer.replace(/r(a|as|amos|ais|an)$/, (_, e) => 's' + e.replace('a', 'e')) : answer;
  if (t === answer || t === twin) return 'ok';
  return plain(t) === plain(answer) ? 'accents' : 'no';
}
