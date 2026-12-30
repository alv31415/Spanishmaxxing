// The Help page (the "?" link): shortcuts, what each page is for, and how tags work.
import { h, fill } from '../ui/dom.js';
import { session, toast, kbd } from '../ui/common.js';
import { resetHints } from '../ui/hints.js';
import { issueUrl, FEEDBACK_FORM } from '../shared/feedback.js';

const row = (what, text) => h('tr', {}, h('td', {}, what), h('td', { class: 'muted' }, text));

export function helpView(ctx) {
  const showHintsAgain = () => {
    resetHints();
    toast('Hints will show again on each page');
  };
  // Links that open in a new tab, so the app stays where it is.
  const outside = (href, label) => h('a', { class: 'btn', href, target: '_blank', rel: 'noopener' }, label);
  const about = { ...session.about, browser: navigator.userAgent };
  fill(ctx.page, h('div', { class: 'help' },
    h('h1', {}, 'Help'),
    h('p', {}, 'Each card is shown again just before you are likely to forget it. '
      + 'Review what is due each day; the app works out the timing from your grades.'),

    h('h2', {}, 'Keyboard shortcuts on the Review words page'),
    h('table', {},
      row(kbd('space'), 'Flip the card. Pressed again, it grades the card Good; after a typed answer, the grade the check suggests (the highlighted one).'),
      row([kbd('1'), kbd('2'), kbd('3'), kbd('4')], 'Grade: Again (forgot), Hard, Good, Easy.'),
      row(kbd('u'), 'Undo the last grade.'),
      row(kbd('b'), 'Show or hide how the words are built (once the answer is showing).'),
      row(kbd('s'), 'Split words into syllables, or join them again.'),
      row(kbd('p'), 'Play the Spanish again, once the answer is showing (shift-click the 🔊 button to hear it slowly).'),
      row(kbd('t'), 'Switch between flipping cards and typing the answer.')),

    h('h2', {}, 'Pages'),
    h('table', {},
      row('Review words', 'Remember what is on your cards: the ones due today.'),
      row('Practise grammar', 'Conjugate verbs, and choose between ser and estar, por and para. Each new pattern is explained before you are asked. Works without any cards.'),
      row('Cards', 'Search, open and edit your deck.'),
      row('Add', 'Make a new card from any Spanish word or phrase.'),
      row('Discover', 'Suggestions for what to learn next.'),
      row('Stats', 'Your activity, where your words come from, and the ones you mix up.'),
      row('Settings', 'New cards per day, card directions, colours, sound, the “Easy to mix up” box, Latin American words, which tenses to practise.')),

    h('h2', {}, 'Tags'),
    h('p', {}, 'Tags are labels you make up to group cards, such as “colours” or “top 100”. '
      + 'A card can have several. Add them when creating a card or on its page.'),
    h('p', {}, 'On the Cards page, click a tag to see only its cards. On the Review words page, the menu next to the counts '
      + 'switches between all cards and one tag. Each card has a single schedule: reviewing it under one tag counts '
      + 'everywhere, and the daily limit of new cards is shared.'),

    h('h2', {}, 'Tips'),
    h('p', {}, 'The coloured syllable is the stressed one. The colour says how far it is from the end of the word; Settings has the key. Below it, “How it is said” lists the letters that are not said the way they look, such as the silent h of hola: click a word, or break down a card, to see it.'),
    h('p', {}, 'Under the breakdown of a phrase, “How this sentence works” explains the patterns it is built from. With an AI set up, a button asks it to explain that very sentence: it says what each word is doing there, and gives two sentences built the same way to try (“Say it yourself”): add one as a card, or click one of its words to add just that word.'),
    h('p', {}, 'Under what an AI wrote for you (a suggestion, the story of a word, a sentence explanation) there are two thumbs. Say whether it helped, and why if you like: the AI is told the next time it writes that kind of thing. After a thumb down on a story or an explanation, “Write it again” asks for a better one. Settings lists what you have said, and can have stories and explanations asked for by themselves, without the button.'),
    h('p', {}, 'Click any word in a breakdown to see its meanings, where it comes from, words that share its origin, and its conjugation. With an AI set up, a button there has the origin told as a short story.'),
    h('p', {}, 'Use typing mode now and then. When a wrong answer is really another word, the app remembers the pair and shows the two side by side from then on.'),
    h('p', {}, '“Easy to mix up” shows a word beside the cards of yours that look or sound like it; during a review, only the ones you have studied. Two such words are never met for the first time on the same day: learning them together is what mixes them up. A word you already study is not held back. Settings can switch both off.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: showHintsAgain }, 'Show the page hints again')),

    h('h2', {}, 'Feedback'),
    h('p', {}, 'Found something that does not work, or have an idea? Both are welcome. The first two buttons open a page on GitHub with the questions '
      + 'already written; you need a free GitHub account to send it. The third is a short form that needs no account.'),
    h('div', { class: 'row' },
      outside(issueUrl('bug', about), 'Report a problem'),
      outside(issueUrl('idea'), 'Suggest an idea'),
      FEEDBACK_FORM ? outside(FEEDBACK_FORM, 'Use the form instead') : null),
    h('p', { class: 'muted small' }, 'The app sends nothing by itself. A problem report starts with the versions of the app and of your browser, '
      + 'which you can read and delete before sending. Your cards are never included.')));
}
