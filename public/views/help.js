// The Help page (the "?" link): shortcuts, what each page is for, and how tags work.
// Like Settings, it has a menu of its groups at the side, and shows one group at a time (ui/side-menu.js).
import { h, fill } from '../ui/dom.js';
import { session, toast, kbd, outsideLink } from '../ui/common.js';
import { groupOf, sideMenu } from '../ui/side-menu.js';
import { CHECK_EXPLAINED } from '../ui/wordlists.js';
import { resetHints } from '../ui/hints.js';
import { MARKS_EXPLAINED } from '../shared/typed-marks.js';
import { issueUrl, FEEDBACK_FORM } from '../shared/feedback.js';

// The groups of the page, as the menu at its side lists them: the name in the address (#/help/keys), and the name on screen.
const GROUPS = [['basics', 'The basics'], ['keys', 'Keyboard'], ['lists', 'Word lists'], ['texts', 'Texts'], ['tips', 'Tips'], ['feedback', 'Feedback']];

const row = (what, text) => h('tr', {}, h('td', {}, what), h('td', { class: 'muted' }, text));

export function helpView(ctx) {
  const group = groupOf(GROUPS, ctx.arg);
  const showHintsAgain = () => {
    resetHints();
    toast('Hints will show again on each page');
  };
  // Links that open in a new tab, so the app stays where it is.
  const outside = (href, label) => outsideLink(href, label, { class: 'btn' });
  const about = { ...session.about, browser: navigator.userAgent };
  // What each group holds. They are functions, so only the group that is shown gets built.
  const PANES = {
    basics: () => [
      h('p', {}, 'Cards come back just before you’re likely to forget them, based on how you graded them. Try to review a little every day.'),
      h('h2', {}, 'Pages'),
      h('table', {},
        row('Review words', 'Review the cards due today.'),
        row('Practise grammar', 'Verb forms, ser or estar, por or para. You don’t need any cards for this.'),
        row('Cards', 'Search, open and edit your deck.'),
        row('Add', 'Make a new card from any Spanish word or phrase, or many at once from a CSV file.'),
        row('Texts', 'Learn a passage by heart: a poem, a song, a dialogue. Each line becomes a card.'),
        row('Discover', 'Word lists from A1 to B2 or from a link, and suggestions for what to learn next.'),
        row('Stats', 'Your activity, where your words come from, and the ones you mix up.'),
        row('Settings', 'Daily limits, card types, appearance, sound, Latin American Spanish, AI and backups.')),
      h('h2', {}, 'Tags'),
      h('p', {}, 'Use tags to group your cards, such as “food” or “travel”. A card can have several.'),
      h('p', {}, 'To review just one tag, choose it from the menu on the Review words page.'),
      h('h2', {}, 'Listening cards'),
      h('p', {}, 'Turn these on in Settings to hear a word and type it. If you don’t hear anything, click 🔊: browsers block sound until you’ve interacted with the page.'),
    ],
    keys: () => [
      h('p', {}, 'The Review words page has these shortcuts.'),
      h('table', {},
        row(kbd('space'), 'Flip the card. Press again to grade it Good, or with the highlighted grade if you typed your answer.'),
        row([kbd('1'), kbd('2'), kbd('3'), kbd('4')], 'Grade: Again (forgot), Hard, Good, Easy.'),
        row(kbd('u'), 'Undo the last grade.'),
        row(kbd('b'), 'Show or hide how the words are built (once the answer is showing).'),
        row(kbd('s'), 'Split words into syllables, or join them again.'),
        row(kbd('p'), 'Play the Spanish again, once the answer is showing (shift-click the 🔊 button to hear it slowly).'),
        row(kbd('↑'), 'On a listening card, while you type: hear it again (with shift: slowly).'),
        row(kbd('t'), 'Switch between flipping cards and typing the answer.'),
        row(kbd('esc'), 'Close the side panel.')),
      h('h2', {}, 'Without a mouse'),
      h('p', {}, 'On every page, ', kbd('tab'), ' moves to the next button, link or box (with shift: the one before). ', kbd('enter'), ' opens a link or presses a button, and ', kbd('space'), ' also presses buttons. ', kbd('esc'), ' closes the side panel.'),
    ],
    lists: () => [
      h('p', {}, 'Discover has lists of common words from A1 to B2. Add one and you’ll get a few of its words each day, starting with the most common. Each card is tagged with its list, so you can review a list on its own. The lists were written by AI, and you can read about their accuracy on Discover.'),
      h('p', {}, 'You can set separate daily limits for your own cards, word lists and texts in Settings. To go faster, press “More now” to add ten more words.'),
      h('p', {}, h('b', {}, 'Check what I already know first'), ' is an optional switch on each list. ', CHECK_EXPLAINED),
      h('p', {}, 'You can also add a list from a link to a Google Sheet or a CSV file. Its words arrive in the order of the file, and those without English get a translation from the dictionary, marked for you to check.'),
      h('p', {}, 'If a list you’re using is updated, you’ll see the changes on Discover and can choose whether to accept them.'),
    ],
    texts: () => [
      h('p', {}, 'Paste a poem, song or dialogue, with one line per card. For prose, “One sentence per line” splits it for you. Each line also gets a “what comes next” card, which shows you the lines before and asks you to continue.'),
      h('p', {}, 'Open a text to review it on its own, or to see which of its words you don’t have cards for.'),
    ],
    tips: () => [
      h('p', {}, h('b', {}, 'Stress and pronunciation. '), 'The stressed syllable is coloured, and Settings → Look explains what each colour means. Click a word to see which letters aren’t pronounced as you’d expect, like the silent h in hola.'),
      h('p', {}, h('b', {}, 'Sentences. '), 'Break down a phrase to see the grammar behind it. With AI set up, you can get a full explanation, plus two similar sentences to try.'),
      h('p', {}, h('b', {}, 'AI feedback. '), 'Use 👍 and 👎 to tell the AI what you like. It uses your feedback the next time it writes something. After a 👎 on a story or an explanation, you can ask for a new one.'),
      h('p', {}, h('b', {}, 'In context. '), 'Each card shows sentences from your other cards and texts that use the same word. With AI set up, you can ask for three more.'),
      h('p', {}, h('b', {}, 'Word details. '), 'Click any word in a breakdown for its meanings, origin, related words and conjugation.'),
      h('p', {}, h('b', {}, 'Typing mode. '), 'Type your answers to see exactly where you went wrong. ', MARKS_EXPLAINED),
      h('p', {}, h('b', {}, 'Easy to mix up. '), 'When you see a word, the app points out others you know that look or sound like it, including any you’ve confused before. You can turn this off in Settings.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: showHintsAgain }, 'Show the page hints again')),
    ],
    feedback: () => [
      h('p', {}, 'Found a problem or have an idea? Report it on GitHub (you’ll need a free account), or use the form.'),
      h('div', { class: 'row' },
        outside(issueUrl('bug', about), 'Report a problem'),
        outside(issueUrl('idea'), 'Suggest an idea'),
        FEEDBACK_FORM ? outside(FEEDBACK_FORM, 'Use the form instead') : null),
      h('p', { class: 'muted small' }, 'Problem reports include your app and browser versions. You can remove these before sending. Your cards are never included.'),
    ],
  };

  fill(ctx.page, h('div', { class: 'help' },
    h('h1', {}, 'Help'),
    sideMenu({ address: '#/help', label: 'Help', groups: GROUPS, group, pane: PANES[group]() })));
}
