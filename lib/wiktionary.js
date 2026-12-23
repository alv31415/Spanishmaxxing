// Turns one Wiktionary entry (as extracted by kaikki.org) into the few facts this app keeps.
// Used only by scripts/setup.js. A pure function, so the tests can feed it an entry by hand.

import { plain } from '../public/shared/spanish.js';

/** Languages a Spanish word can come from. Others named in an etymology (Portuguese, French "compare …") are cousins, not parents. */
const PARENTS = ['Latin', 'Ancient Greek', 'Greek', 'Arabic', 'Andalusian Arabic', 'Gothic', 'Frankish', 'Basque', 'Celtic', 'Classical Nahuatl',
  'Nahuatl', 'Quechua', 'Taíno', 'Old French', 'Old Occitan', 'French', 'Italian', 'English', 'Catalan', 'Portuguese', 'German', 'Japanese', 'Persian', 'Sanskrit', 'Hebrew', 'Guaraní'];

/** Living languages: often named only for comparison, so they are held to a stricter test (see origins). */
const MODERN = new Set(['French', 'Italian', 'English', 'Catalan', 'Portuguese', 'German', 'Japanese', 'Greek', 'Basque']);

const TENSES = [
  ['present', ['indicative', 'present']],
  ['preterite', ['indicative', 'preterite']],
  ['imperfect', ['indicative', 'imperfect']],
  ['future', ['future', 'indicative']],
  ['conditional', ['conditional', 'indicative']],
  ['subjunctive', ['present', 'subjunctive']],
  ['subjunctive-past', ['imperfect', 'subjunctive']],
];
const PERSONS = [['first-person', 'singular'], ['second-person', 'singular'], ['third-person', 'singular'],
  ['first-person', 'plural'], ['second-person', 'plural'], ['third-person', 'plural']];

/** { present: ['tengo', 'tienes', …six persons], …, gerund, participle } or null when the entry has no full table */
function conjugation(forms) {
  const rows = forms.filter((f) => f.source === 'conjugation' && f.tags);
  const has = (f, tags) => tags.every((t) => f.tags.includes(t));
  // left out: vos forms, negative commands, forms with pronouns attached, the -se twin of the past subjunctive
  const usable = rows.filter((f) => !f.tags.some((t) => ['vos-form', 'imperative', 'negative', 'object-first-person', 'combined-form', 'imperfect-se'].includes(t)) && /^\p{L}+$/u.test(f.form));
  const out = {};
  for (const [name, tags] of TENSES) {
    out[name] = PERSONS.map(([person, number]) => {
      const f = usable.find((x) => has(x, [...tags, person, number]) && !(name !== 'conditional' && x.tags.includes('conditional')));
      return f?.form.normalize('NFC') ?? '';
    });
  }
  if (out.present.filter(Boolean).length < 6 || out.preterite.filter(Boolean).length < 6) return null;
  out.gerund = rows.find((f) => f.tags.includes('gerund'))?.form ?? '';
  out.participle = rows.find((f) => has(f, ['participle', 'past', 'singular', 'masculine']))?.form ?? '';
  return out;
}

/** The readable part of an etymology: the extract puts a flattened family tree in front of the prose. */
export function cleanEtymology(text, word) {
  if (!text) return '';
  let t = text;
  if (t.startsWith('Etymology tree')) {
    const lines = t.split('\n');
    const end = lines.findLastIndex((l) => l.startsWith('Spanish ') && l.includes(word) && l.length < word.length + 24);
    t = lines.slice(end + 1).join('\n');
  }
  return t.replace(/\s+/g, ' ').trim();
}

/** Some links hold a stray %, which decodeURIComponent refuses; those are kept as they are. */
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

/** "Latin:_wind" / "Old_Spanish" -> "Latin" / "Old Spanish" */
const langOf = (target) => decode(target.split('#')[1] || '').replace(/:.*$/, '').replaceAll('_', ' ');

/** Which older words, and which other Spanish words, an etymology names. */
function origins(entry, prose) {
  const roots = [], spanish = [];
  for (const [shown, target] of entry.etymology_links || []) {
    const lang = langOf(target);
    if (/^-|-$/.test(shown) || !prose.includes(shown)) continue; // an ending such as -ānus, or only in the family tree
    if (lang === 'Spanish') {
      // only a word this one is made from, or its twin: "from cansar", "in- + cansable", "doublet of pesar".
      // Elsewhere an etymology names Spanish words for comparison ("with the -br- of hombre").
      const at = prose.indexOf(shown), before = prose.slice(0, at), after = prose.slice(at + shown.length);
      if (!/clipping|euphemism/i.test(prose) && (/(\bfrom|\+|\b(doublet|participle|feminine|diminutive|augmentative|form) of)\s*$/i.test(before) || /^ (\([^)]*\) )?\+/.test(after))) spanish.push(shown);
      continue;
    }
    if (!PARENTS.includes(lang)) continue;
    // Where is it named? "Catalan cançó", not the first "cançó" (which may sit inside Old Spanish cançón).
    // Only the ancient languages may be named without their label right in front ("Latin tenēre, teneō").
    const labelled = prose.indexOf(`${lang} ${shown}`);
    if (labelled < 0 && MODERN.has(lang)) continue;
    const at = labelled < 0 ? prose.indexOf(shown) : labelled;
    // After "Cognate with" or "Compare" come relatives, not ancestors. That holds until the end of the
    // sentence, or of the brackets: "from Old Occitan espaignol (compare Catalan espanyol), from Latin …"
    const before = prose.slice(0, at).replace(/\([^()]*\)/g, '').split(/\. (?=[A-Z])/).at(-1);
    if (/\b(cognate|compare[sd]?|comparison|cf\.|akin|related to|whence|displaced|unrelated|influence)/i.test(before)) {
      if (lang === 'English') roots.push({ lang: 'English cousin', term: shown });
      continue;
    }
    // the page name is the plain spelling (manus), the text shows vowel lengths (mānus): group by page
    const page = decode(target.split('#')[0]).replaceAll('_', ' ').replace(/^Reconstruction:[^/]+\//, '*');
    const term = page || shown;
    if (/\s/.test(term)) {
      // "dies Mercurii" is filed under each of its words too: "dies" is what ties the days of the week together
      for (const part of term.split(/\s+/)) if (part.length > 3) roots.push({ lang, term: part });
    } else if (term.length < 3) continue; // a bare particle, such as Arabic wa- (and)
    roots.push({ lang, term });
  }
  return { roots, spanish };
}

const VULGAR = /\b(fuck|shit|cunt|cock|bitch|asshole|bullshit|wank|bugger|whore|slut|faggot|nigg|ass\b|damn|tits)/i;
/** Is this translation of an example usable? Some are a book title, or a request to add one. */
const goodTranslation = (spanish, english) => !/please add|translation of this/i.test(english) && !VULGAR.test(english)
  && english.split(' ').length >= spanish.split(' ').length * 0.5;

/**
 * Wiktionary's "related" lists mix true relatives (cansar, cansancio) with words that merely belong to
 * the same topic (noche, tarde). Relatives look alike: one contains the beginning of the other.
 */
export function kin(a, b) {
  const x = plain(a), y = plain(b), n = Math.min(4, x.length, y.length);
  if (n < 3) return false;
  let same = 0;
  while (same < Math.min(x.length, y.length) && x[same] === y[same]) same++;
  return same >= 4 || (same === 3 && Math.min(x.length, y.length) <= 7) || (n === 4 && (x.includes(y.slice(0, 4)) || y.includes(x.slice(0, 4))));
}

const simple = (w) => typeof w === 'string' && /^\p{L}+$/u.test(w);
const SKIP_SENSE = new Set(['misspelling', 'obsolete']);

export function parseEntry(entry) {
  const word = entry.word.normalize('NFC');
  const senses = [], forms = [], examples = [];
  const links = new Set();
  for (const s of entry.senses || []) {
    const parent = s.form_of?.[0]?.word || s.alt_of?.[0]?.word;
    if (parent) {
      if (/^\p{L}+$/u.test(word)) forms.push({ form: word, lemma: parent.normalize('NFC'), how: (s.glosses?.at(-1) || '').replace(new RegExp(` of ${parent}.*$`, 'u'), '') });
      continue;
    }
    const gloss = s.glosses?.join(': ');
    if (!gloss) continue;
    const old = (s.tags || []).some((t) => SKIP_SENSE.has(t));
    senses.push({ gloss, ...(s.tags?.includes('dated') || s.tags?.includes('archaic') || old ? { old: true } : {}),
      ...(s.tags?.includes('vulgar') || VULGAR.test(gloss) ? { vulgar: true } : {}),
      ...(s.raw_glosses?.[0]?.match(/^\(([^)]*)\)/) ? { label: s.raw_glosses[0].match(/^\(([^)]*)\)/)[1] } : {}) });
    for (const x of s.examples || []) {
      const english = x.english || x.translation;
      if (x.text && english && x.text.length <= 140 && goodTranslation(x.text, english)) {
        examples.push({ spanish: x.text.replace(/\s+/g, ' '), english: english.replace(/\s+/g, ' '), quote: x.type === 'quote' || x.type === 'quotation' ? 1 : 0 });
      }
    }
    for (const r of [...(s.derived || []), ...(s.related || [])]) if (simple(r.word) && kin(word, r.word)) links.add(r.word);
  }
  for (const r of [...(entry.derived || []), ...(entry.related || [])]) if (simple(r.word) && kin(word, r.word)) links.add(r.word);

  if (senses.length && entry.pos !== 'verb') {
    for (const f of entry.forms || []) {
      if (!simple(f.form) || f.form === word) continue;
      const how = (f.tags || []).filter((t) => ['feminine', 'masculine', 'plural'].includes(t)).join(' ');
      if (how) forms.push({ form: f.form, lemma: word, how });
    }
  }
  const etymology = cleanEtymology(entry.etymology_text, word);
  const { roots, spanish } = senses.length ? origins(entry, etymology) : { roots: [], spanish: [] };
  for (const w of spanish) if (simple(w)) links.add(w);
  links.delete(word);
  const g = entry.head_templates?.find((t) => t.name === 'es-noun' || t.name === 'es-proper noun')?.args?.['1'] || '';
  return {
    word, pos: entry.pos, senses, forms, examples, etymology, roots, links: [...links],
    gender: g, conjugation: entry.pos === 'verb' && entry.forms ? conjugation(entry.forms) : null,
  };
}
