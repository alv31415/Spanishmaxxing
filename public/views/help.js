// The Help page (the "?" link): shortcuts, what each page is for, and how tags work.
import { h, fill } from '../ui/dom.js';
import { session, toast, kbd, outsideLink } from '../ui/common.js';
import { CHECK_EXPLAINED } from '../ui/wordlists.js';
import { resetHints } from '../ui/hints.js';
import { issueUrl, FEEDBACK_FORM } from '../shared/feedback.js';

const row = (what, text) => h('tr', {}, h('td', {}, what), h('td', { class: 'muted' }, text));

export function helpView(ctx) {
  const showHintsAgain = () => {
    resetHints();
    toast('Hints will show again on each page');
  };
  // Links that open in a new tab, so the app stays where it is.
  const outside = (href, label) => outsideLink(href, label, { class: 'btn' });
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
      row(kbd('↑'), 'On a listening card, while you type: hear it again (with shift: slowly).'),
      row(kbd('t'), 'Switch between flipping cards and typing the answer.')),

    h('h2', {}, 'Listening cards'),
    h('p', {}, 'Switched off to start with. Tick “Also study listening cards” in Settings and every word gets one more card: you hear the Spanish and type what you heard, whether typing mode is on or not. '
      + 'If what you typed sounds the same but is another spelling (vaca, baca), the check says so and suggests Hard, not Again. If you hear nothing, press the 🔊 button: a browser plays no sound on a page you have not clicked or typed on yet.'),

    h('h2', {}, 'Pages'),
    h('table', {},
      row('Review words', 'Remember what is on your cards: the ones due today.'),
      row('Practise grammar', 'Conjugate verbs, and choose between ser and estar, por and para. Each new pattern is explained before you are asked. Works without any cards.'),
      row('Cards', 'Search, open and edit your deck.'),
      row('Add', 'Make a new card from any Spanish word or phrase, or many at once from a CSV file.'),
      row('Texts', 'Learn a passage by heart: a poem, a song, a dialogue. Each line becomes a card.'),
      row('Discover', 'Ready-made word lists to fetch, from A1 to B2, and suggestions for what to learn next.'),
      row('Stats', 'Your activity, where your words come from, and the ones you mix up.'),
      row('Settings', 'New cards per day (for your own cards, for word lists and for texts), card directions, listening cards, light or dark and the colours of the app, sound, the “Easy to mix up” box, Latin American words, which tenses to practise, and your backups (download one, or upload it to get your deck back).')),

    h('h2', {}, 'Tags'),
    h('p', {}, 'Tags are labels you make up to group cards, such as “colours” or “top 100”. '
      + 'A card can have several. Add them when creating a card or on its page.'),
    h('p', {}, 'On the Cards page, click a tag to see only its cards. On the Review words page, the menu next to the counts '
      + 'switches between all cards and one tag. Each card has a single schedule: reviewing it under one tag counts '
      + 'everywhere, and the daily limits of new cards are shared.'),

    h('h2', {}, 'Word lists'),
    h('p', {}, 'Discover offers the most common words of the levels A1, A2, B1 and B2. The app does not come with these words: “Fetch” downloads the list you chose. '
      + 'Its words then become cards a few each day, most common first, and every card of the list carries the list’s tag, so the Review words page can show that list alone. '
      + 'A word you already have as a card is not duplicated; it just gets the tag. The lists are by SpanishForge (CC BY-SA 4.0), with meanings and levels written by AI; Discover says how far to trust them.'),
    h('p', {}, 'Your own cards, word lists and texts each have their own daily limit of new cards (Settings); one switch there puts all of them under a single limit instead. '
      + 'The limit is a pace, not a cap: “More now” turns the next ten words into cards on the spot, as often as you like, and you can start another list at any time.'),
    h('p', {}, h('b', {}, 'Check what I already know first'), ' is an optional switch on each list. ', CHECK_EXPLAINED),
    h('p', {}, 'When the app is opened it asks SpanishForge whether a list you have has changed. A change is shown on Discover first, with the cards it would touch, and nothing is taken in until you say so.'),

    h('h2', {}, 'Texts'),
    h('p', {}, 'Paste a passage on the Texts page, one line per card (“One sentence per line” cuts prose for you), check the translations and save. Each line is an ordinary card, asked both ways. '
      + 'It also gets a third card, “what comes next”: you see the lines before it and say the line. Knowing every line is not yet knowing the text; that card is what joins them.'),
    h('p', {}, 'The title becomes a tag, so “Review this text” studies that passage alone. The page of a text also lists its words you have no card for. '
      + 'With an AI set up, a button translates the whole passage, keeping the translations you typed that are right. Deleting a text asks whether its cards should go too.'),

    h('h2', {}, 'Tips'),
    h('p', {}, 'The coloured syllable is the stressed one. The colour says how far it is from the end of the word; Settings has the key. Below it, “How it is said” lists the letters that are not said the way they look, such as the silent h of hola: click a word, or break down a card, to see it.'),
    h('p', {}, 'Under the breakdown of a phrase, “How this sentence works” explains the patterns it is built from. With an AI set up, a button asks it to explain that very sentence: it says what each word is doing there, and gives two sentences built the same way to try (“Say it yourself”): add one as a card, or click one of its words to add just that word.'),
    h('p', {}, 'Under what an AI wrote for you (a suggestion, example sentences, the story of a word, a sentence explanation) there are two thumbs. Say whether it helped, and why if you like: the AI is told the next time it writes that kind of thing. After a thumb down on a story or an explanation, “Write it again” asks for a better one. Settings lists what you have said, and can have stories and explanations asked for by themselves, without the button.'),
    h('p', {}, '“In context” lists sentences that use a card’s word, in any form: longer cards of yours and lines of your texts, found by themselves. With an AI set up, the card’s page has a button that asks for three short ones showing its different uses. A card that is a sentence itself (more than four words) has no button; it shows the longer cards and lines that hold the whole sentence, if there are any.'),
    h('p', {}, 'Click any word in a breakdown to see its meanings, where it comes from, words that share its origin, and its conjugation. With an AI set up, a button there has the origin told as a short story.'),
    h('p', {}, 'Use typing mode now and then. What you typed is shown under the answer with its mistakes marked: a crossed-out letter does not belong, a dotted line is an accent to check, and _ is a letter or a space you left out. When a wrong answer is really another word, the app remembers the pair and shows the two side by side from then on.'),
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
