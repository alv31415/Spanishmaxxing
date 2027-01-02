// Small pieces used by several pages: what we know about the session, messages, Spanish text, labels.
import { $, h, fill } from './dom.js';
import { STRESS_KINDS, STRESS_NAMES, WORD, stress } from '../shared/spanish.js';
import { isSubmitEnter, composing } from '../shared/keys.js';

/** Facts refreshed from GET /api/state on every navigation (see route() in app.js). */
export const session = {
  settings: { stressColors: true, showSyllables: false, breakdownDepth: 'parts', autoSpeak: true, latinAmerica: false },
  ai: false,          // can the AI be asked: is there a key for the chosen provider, and is it not switched off?
  aiOff: false,       // switched off for this run, whatever keys there are
  aiName: 'AI',       // what to call it on buttons: 'Claude', 'OpenAI', 'Gemini'
  providers: [],      // the providers to choose from, each with the end of its key if there is one ("…aB3d")
  deckSize: 0,        // number of notes; 0 means a first-time user
  starterCount: 0,    // how many example cards the welcome screen offers
  sandbox: false,     // is this the test copy (npm run sandbox)?
  about: {},          // the versions running ({ version, node, platform }), put into bug reports
};

// ---------- messages ----------
let toastTimer;
const hideMessage = () => { $('#toast').hidden = true; fill($('#said')); fill($('#alarm')); };
/** Puts a message at the bottom of the screen, in place of the one before. `stays`: until it is closed, and it gets a button for that. */
function say(message, stays) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  fill(el, h('span', {}, message), stays ? h('button', { title: 'Close this message', 'aria-label': 'Close this message', onclick: hideMessage }, '×') : null);
  el.classList.toggle('stays', stays);
  el.hidden = false;
  // The same words for someone who cannot see them (the two parts are in index.html). A screen reader reads
  // out what is newly put into such a part, so each message goes in as a new piece, also when it repeats the last one.
  fill($('#said'), stays ? null : h('span', {}, message));
  fill($('#alarm'), stays ? h('span', {}, message) : null);
  if (!stays) toastTimer = setTimeout(hideMessage, 2600);
}
let boxes = 0;
/**
 * A label and the box it names, tied together:  labelled('English', fields.english)
 * Tied means that a screen reader says "English" when you reach the box, and that a click on the word puts you
 * in it. The tie is the box's id, repeated in the label's `for`. The id is a number counted up here, because a
 * card's form can be on screen twice (on the page and in the side panel) and an id must not be.
 */
export function labelled(text, box) {
  box.id ||= 'box' + ++boxes;
  return [h('label', { for: box.id }, text), box];
}

/** A short message that something was done ("Saved"). It goes away by itself after a moment. */
export const toast = (message) => say(message, false);
/**
 * A message that something went wrong. It stays until you close it, until the next message takes its
 * place, or until unsay() takes it back: an explanation ("This tag belongs to the word list …") takes longer to read than a moment.
 */
export const problem = (message) => say(message, true);
/** Takes `message` off the screen if it is the one showing: for a message that has stopped being true. */
export function unsay(message) {
  if ($('#toast span')?.textContent === message) hideMessage();
}

/** Hover tooltips: any element with a data-tip attribute shows that text next to the mouse. */
export function installTooltips() {
  const tip = $('#tip');
  document.addEventListener('mousemove', (e) => {
    const el = e.target.closest?.('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    tip.style.left = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = e.clientY - 34 + 'px';
  });
}

// ---------- things the browser remembers between visits ----------
// localStorage is a small key/value store the browser keeps per site address. It can be switched
// off (private windows), so reads and writes must not be allowed to break the page.
export function recall(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function remember(key, value) {
  try {
    if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, String(value));
  } catch { /* storage unavailable: the choice just will not be remembered */ }
}

/**
 * The tag the Review page is narrowed to (0: all cards), remembered between visits.
 *
 * It is remembered by its id and its name together. The id alone is not enough: the database can
 * give the id of a deleted tag to the next tag you make, so a remembered "3" could come to mean a
 * tag you never chose. Review sends both, and the server takes the choice to be gone unless tag 3
 * still has that name (reviewScope in server.js).
 */
export const reviewScope = {
  get: () => Number(recall('scope')) || 0,
  /** The name remembered with it, or '' if there is none (a choice made before names were kept). */
  name: () => recall('scopeName') || '',
  /** What to add to a request's address for this tag: '?tag=3&name=colours', or '' for all cards. */
  query: (id, name) => (!id ? '' : `?tag=${id}` + (name ? '&name=' + encodeURIComponent(name) : '')),
  set(tagId, name = '') {
    remember('scope', tagId || null);
    remember('scopeName', (tagId && name) || null);
  },
};
/** Opens Review narrowed to this tag. */
export function reviewTag(tagId, name) {
  reviewScope.set(tagId, name);
  location.hash = '#/review';
}

// ---------- Spanish text ----------
/**
 * Spanish text with the stressed syllable of each word coloured by kind (aguda, llana, …) and, when
 * the syllable setting is on, words split into syllables: can·sa·do.
 *   color      false for plain text
 *   syllables  true or false to override the setting
 * A one-syllable word is left alone: there is nothing to choose.
 */
export function es(text, { cls = '', color = true, syllables = session.settings.showSyllables } = {}) {
  const out = h('span', { class: `es ${session.settings.stressColors && color ? 'stress' : ''} ${cls}`, lang: 'es' });
  let end = 0;
  const shown = text.normalize('NFC');
  for (const m of shown.matchAll(WORD)) {
    out.append(shown.slice(end, m.index));
    end = m.index + m[0].length;
    const s = stress(m[0]);
    s.parts.forEach((part, i) => {
      if (i && syllables) out.append(h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'));
      const kind = i === s.index ? s.kind : i === s.secondary ? 'secondary' : '';
      out.append(kind ? h('span', { class: 's-' + kind }, part) : part);
    });
  }
  out.append(shown.slice(end));
  return out;
}

/** "esdrújula — stressed on the third-to-last syllable (the written accent marks it)"; '' for one syllable. */
export function stressNote(word) {
  const s = stress(word);
  return s.index < 0 ? '' : `${STRESS_NAMES[s.kind]} — ${STRESS_KINDS[s.kind]} (${s.rule})`;
}

// ---------- labels ----------
const DIRECTION_LABELS = { es2en: 'ES → EN', en2es: 'EN → ES', listen: '🔊 → ES', next: 'next line' };
export const directionLabel = (direction) => DIRECTION_LABELS[direction];

/** plural(1, 'card') -> "1 card";  plural(3, 'card') -> "3 cards" */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "in 5 min", "in 3 h", "in 12 d", or "due now" for a time in ms since 1970. */
export function fmtDue(ms) {
  const minutes = (ms - Date.now()) / 60000;
  if (minutes <= 0) return 'due now';
  if (minutes < 60) return `in ${Math.ceil(minutes)} min`;
  if (minutes < 60 * 24) return `in ${Math.round(minutes / 60)} h`;
  return `in ${Math.round(minutes / 1440)} d`;
}

export const dayLabel = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** A keyboard key drawn as a small box. */
export const kbd = (key) => h('kbd', {}, key);

// ---------- forms ----------
/** { spanish: <input>, english: <input> }  ->  { spanish: 'hola', english: 'hello' } */
export const formValues = (fields) => Object.fromEntries(Object.entries(fields).map(([name, el]) => [name, el.value]));

/** Enter in one of these single-line boxes runs `save` (see isSubmitEnter for which Enters count). */
export function saveOnEnter(inputs, save) {
  for (const input of inputs) {
    input.addEventListener('keydown', (e) => {
      if (!isSubmitEnter(e)) return;
      e.preventDefault();
      save();
    });
  }
}

/**
 * Copies text to the clipboard; resolves with whether the browser allowed it. `text` may be a promise:
 * Safari only allows copying at the moment of the click, so the copy must start before the text has arrived.
 */
export async function copyText(text) {
  try {
    if (typeof ClipboardItem === 'undefined') await navigator.clipboard.writeText(await text);
    else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': Promise.resolve(text).then((t) => new Blob([t], { type: 'text/plain' })) })]);
    return true;
  } catch { return false; }
}

/**
 * Runs `work` (something that waits, such as a request to the AI) while `button` is switched off
 * and shows `label`, e.g. "Asking Claude…". The button is put back however `work` ends, also when
 * it fails, so it can never be left stuck. Resolves with whatever `work` returns.
 */
export async function withBusy(button, label, work) {
  const before = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = before;
  }
}

/** withBusy for a request to the AI: the button says "Asking Claude…" (or whichever AI is set up) meanwhile. */
export const askAi = (button, work) => withBusy(button, `Asking ${session.aiName}…`, work);

// ---------- small pieces several pages draw the same way ----------
/** A tick box with its label after it. `label` is text or elements. */
export const checkBox = (checked, onchange, ...label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange }), label);

/** A chip that is a button and can be on or off (a tag in a picker, a depth of the breakdown, a tense). */
export const pickChip = (on, label, attrs) => h('button', { ...attrs, class: 'chip pick' + (on ? ' on' : '') }, label);

/** A link that opens in a new tab, so the app stays where it is. `attrs`: anything more, such as a class. */
export const outsideLink = (href, label, attrs = {}) => h('a', { ...attrs, href, target: '_blank', rel: 'noopener' }, label);

/** Escape pressed anywhere inside `el` runs `cancel`, and goes no further (it would otherwise close the whole side panel). */
export function escapeTo(el, cancel) {
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || composing(e)) return;
    e.stopPropagation();
    cancel();
  });
}

/**
 * Call after a card was added, edited or deleted from a shared form. The page on screen hears it
 * through ctx.onDeckChanged() and brings itself up to date (see route() in app.js).
 */
export const deckChanged = () => document.dispatchEvent(new Event('deckchanged'));

/** Opens the Add page with this text filled in. */
export function goAdd(spanish) {
  location.hash = '#/add?text=' + encodeURIComponent(spanish);
}
