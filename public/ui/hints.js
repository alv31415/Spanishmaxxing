// First-visit hints: one short strip per page, shown above the page until "Got it" is clicked.
// Dismissals are remembered in the browser, so a hint appears once per browser and address.
import { $, h, fill } from './dom.js';
import { kbd, recall, remember } from './common.js';

// Each entry is a function so the elements are built fresh every time the hint is shown.
const HINTS = {
  review: () => [
    'Recall the answer, press ', kbd('space'), ' to flip, then grade yourself ', kbd('1'), '–', kbd('4'),
    '. Honest grades decide when the card comes back. ', kbd('s'), ' splits words into syllables, ',
    kbd('b'), ' shows how they are built, ', kbd('t'), ' switches to typing, which also catches words you mix up.',
  ],
  cards: () => [
    'Everything in your deck. Click a card to edit it, see its breakdown and give it tags. '
    + 'Tags group cards any way you like (a card can have several); click one below to filter, '
    + 'or pick it on the Review words page to study just that group.',
  ],
  add: () => [
    'A translation is filled in for you as you type. Check it, add tags if you like, then save.',
  ],
  texts: () => [
    'Paste a passage, put each line on its own row, and save. Every line becomes a card; extra “what comes next” '
    + 'cards show you the lines before and ask for the following one, which is what lets you recite the whole text.',
  ],
  practice: () => [
    'Verb forms, ser or estar, por or para; the words on your cards are under Review words. A new pattern is explained before it is asked, and “Show the rule” brings the explanation back. Type the form and press ', kbd('enter'), '.',
  ],
  discover: () => [
    'Word lists from A1 to B2 can be fetched here: their words become cards a few each day. Below them are ideas for what to learn next, mostly relatives of words you already have. Add one with a click, or dismiss it. '
    + 'An AI can also suggest words connected to your deck, to one tag, or to your interests.',
  ],
  stats: () => [
    'How much you review, where your words come from, which ones you mix up, and how far along each tag is.',
  ],
};

export const hasHint = (name) => name in HINTS;

/** Shows the hint for a page, or hides the strip if there is none or it was dismissed. */
export function showHint(name) {
  const box = $('#hint');
  if (!hasHint(name) || recall('hint:' + name) === '1') { box.hidden = true; return; }
  const dismiss = () => { remember('hint:' + name, '1'); box.hidden = true; };
  fill(box, h('div', {}, h('span', {}, HINTS[name]()), h('button', { onclick: dismiss }, 'Got it')));
  box.hidden = false;
}

/** Forgets every dismissal, so each hint shows again (the button on the Help page). */
export function resetHints() {
  for (const name of Object.keys(HINTS)) remember('hint:' + name, null);
}
