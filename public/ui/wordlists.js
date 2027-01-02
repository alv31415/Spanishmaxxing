// The "Word lists" part of the Discover page: ready-made lists (A1, A2, B1, B2) to add, a list of your own
// from a link (list-link.js), and the progress of the ones you have. What happens behind each button is in lib/wordlists.js.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { toast, problem, withBusy, reviewTag, plural, checkBox, outsideLink, es } from './common.js';
import { listLink, mayCheck } from './list-link.js';

/** What the check is, in the same words wherever the switch appears. */
export const CHECK_EXPLAINED = 'Go through the words you’ve probably met already, based on your cards, and say which ones you know. Those come back once in about three weeks, just to make sure. Everything else becomes new cards.';

/** Where the lists come from and how far to trust them: shown with the lists, always. */
const aboutTheLists = () => h('details', {}, h('summary', { class: 'muted small' }, 'About the A1 to B2 lists'),
  h('div', { class: 'info small' },
    h('p', {}, h('b', {}, 'Source. '), 'The words, levels and meanings are by ', outsideLink('https://github.com/SpanishForge/phrases-data', 'SpanishForge'),
      ' (', outsideLink('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0'),
      '). They’re ordered by how common they are in film subtitles (', outsideLink('https://github.com/hermitdave/FrequencyWords', 'FrequencyWords'),
      ', from OpenSubtitles 2018 through OPUS, CC BY-SA 4.0), so you’ll see a lot of crime and war in the higher levels, and a few vulgar or sexual words.'),
    h('p', {}, h('b', {}, 'Written by AI. '), 'AI models wrote the meanings and chose the levels, and a second company’s model checked them. They haven’t been reviewed by a teacher.'),
    h('p', {}, h('b', {}, 'Accuracy. '), 'An AI also read through all 4,700 entries for this app (September 2026 version). '
      + 'Of the 1,412 words that also appear on a British school list, 99% had a matching meaning. If you spot a mistake, edit the card.'),
    h('p', {}, h('b', {}, 'Levels. '), 'These aren’t official, but nine in ten words are within one level of the Instituto Cervantes syllabus. '
      + 'Some everyday words are missing, such as diccionario, bocadillo and impresora.'),
    h('p', {}, h('b', {}, 'Changes for this app. '), 'Nouns come with their article, and verbs share a card with their -se form. '
      + 'Twelve words with two meanings have a card for each (el cura, a priest; la cura, a cure). One spelling mistake and the missing question marks are fixed too. '
      + 'Latin American words are only included if you turn them on in ', h('a', { href: '#/settings/america' }, 'Settings'), '.')));

// What happened to your card for a changed word (cardEffect in lib/list-updates.js).
// Each as [for a change that is waiting, for one in the record].
const CARD_EFFECT = {
  updated: ['your card would be updated', 'your card was updated'],
  // you reworded it, or it came from another list
  edited: ['your card would be kept: it’s worded differently', 'your card was kept: it was worded differently'],
  own: ['your card would be kept: you made it yourself', 'your card was kept: you made it yourself'],
  kept: ['your card would be kept as it is', 'your card was kept as it was'],
  same: ['your card already says the same', 'your card already said the same'],
  none: ['not a card yet', 'not a card'],
};
const SHOWN_CHANGES = 60; // rows drawn at first; a button shows the rest

/**
 * The changed words of a list as a table: what the list said before and after, and what that does
 * (or did) to your card. Used for a change that is waiting and for the record of past ones.
 *   items   [{ kind, spanish, before, after, card, cardBefore, cardAfter, noteId, ts?, applied? }]
 *   past    true for the record: adds the date, and says "was" where the preview says "would be"
 */
function changeTable(items, { past = false } = {}) {
  const box = h('div');
  const cardCell = (i) => {
    if (past && i.card === 'none' && i.cardSince) return h('td', {}, 'not a card then; ', h('a', { href: '#/note/' + i.cardSince }, 'a card now'));
    const effect = past && !i.applied ? (i.card === 'none' ? 'not a card' : 'your card was left as it was') : CARD_EFFECT[i.card][past ? 1 : 0];
    return h('td', {}, i.noteId ? [h('a', { href: '#/note/' + i.noteId }, 'card'), ': '] : null, effect,
      i.card === 'updated' ? h('div', { class: 'small' }, h('span', { class: 'muted' }, i.cardBefore), ' → ', i.cardAfter) : null,
      i.card === 'edited' || i.card === 'own' ? h('div', { class: 'muted small' }, past ? 'yours said: ' : 'yours says: ', i.cardBefore) : null);
  };
  const row = (i) => h('tr', { class: past && !i.applied ? 'set-aside' : '' },
    past ? h('td', { class: 'muted small' }, date(i.ts), i.applied ? '' : h('div', {}, 'set aside')) : null,
    h('td', {}, es(i.spanish)),
    h('td', {}, i.kind),
    h('td', { class: 'small' }, i.before ? h('div', { class: 'muted' }, i.before) : null, i.after ? h('div', {}, i.before ? '→ ' : '', i.after) : null),
    cardCell(i));
  const draw = (all) => fill(box,
    h('table', { class: 'changes' },
      h('tr', {}, past ? h('th', {}, 'When') : null, h('th', {}, 'Word'), h('th', {}, ''), h('th', {}, 'The list said → says'), h('th', {}, 'Your card')),
      (all ? items : items.slice(0, SHOWN_CHANGES)).map(row)),
    !all && items.length > SHOWN_CHANGES
      ? h('button', { class: 'btn quiet small', onclick: () => draw(true) }, `Show all ${items.length}`) : null);
  draw(false);
  return box;
}

const date = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const dateTime = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
const percent = (part, total) => (total ? (100 * part / total).toFixed(1) + '%' : '0%');

export function wordLists() {
  const box = h('div', { class: 'wordlists' });

  const checkSwitch = (checked, onchange) => h('div', {},
    checkBox(checked, onchange, 'Check what I already know first'),
    h('details', {}, h('summary', { class: 'muted small' }, 'What does the check do?'), h('p', { class: 'muted small' }, CHECK_EXPLAINED)));

  // ---------- a list you have not fetched ----------
  function offer(list) {
    let placement = false;
    const button = h('button', { class: 'btn primary', onclick: fetchIt }, 'Add');
    async function fetchIt() {
      let fetchedList;
      try {
        fetchedList = await withBusy(button, 'Downloading…', () => api('POST', `/lists/${list.id}/fetch`, { placement }));
      } catch (e) { problem(e.message); return; }
      await added({ ...fetchedList, id: list.id, title: list.title }, placement);
    }
    return h('div', { class: 'wordlist' },
      h('div', {},
        h('div', { class: 'row' }, h('b', {}, list.title), h('span', { class: 'chip' }, `about ${list.words} words`)),
        h('p', { class: 'muted small about-list' }, list.description),
        checkSwitch(false, (e) => { placement = e.target.checked; }),
        h('p', { class: 'muted small' }, 'By ', outsideLink(list.sourceUrl, list.source), ', ', outsideLink(list.licenceUrl, list.licence), '. Meanings and levels written by AI. 0.4 MB download.')),
      h('div', { class: 'row top' }, button));
  }

  // ---------- a list you have ----------
  function mine(list, d) {
    const f = list.fetched;
    const change = async (patch, box = null) => { // box: the tick box it came from, put back if nothing was saved
      try { await api('PUT', '/lists/' + list.id, patch); } catch (e) {
        problem(e.message);
        if (box) box.checked = !box.checked;
        return;
      }
      await draw();
    };
    const more = h('button', { class: 'btn', title: 'Add ten more words today', onclick: async () => {
      try {
        const r = await withBusy(more, 'Adding…', () => api('POST', `/lists/${list.id}/more`));
        toast(r.added ? `${plural(r.added, 'word')} added to today` : 'No words left to add');
      } catch (e) { problem(e.message); }
      await draw();
    } }, 'More now');
    const remove = async () => {
      if (!confirm(`Remove ${list.title}? You’ll keep the cards you have${f.waiting ? `, but won’t get the ${plural(f.waiting, 'remaining word')}` : ''}.`)) return;
      await api('DELETE', '/lists/' + list.id);
      await draw();
    };

    // The cards that only had the dictionary's translation, and took this list's when you added it. Shown until "Got it".
    const SHOWN = 8;
    const replaced = !f.replaced.length ? null : h('div', { class: 'changed' },
      h('p', { class: 'small' }, h('b', {}, `This list replaced ${plural(f.replaced.length, 'automatic translation')} in your cards:`)),
      h('ul', { class: 'small' }, f.replaced.slice(0, SHOWN).map((r) => h('li', {},
        h('a', { href: '#/note/' + r.noteId }, es(r.spanish)), ': ', h('span', { class: 'muted' }, r.before), ' → ', r.after))),
      f.replaced.length > SHOWN ? h('p', { class: 'muted small' }, `…and ${f.replaced.length - SHOWN} more.`) : null,
      h('button', { class: 'btn small', onclick: () => change({ seen: true }) }, 'Got it'));

    // The list's source has changed since you fetched it. Nothing has been taken in: this box says
    // what would change, word by word and card by card, and waits for you to decide.
    const details = h('div');
    const seeUpdate = async (button) => {
      const { update } = await withBusy(button, 'Loading…', () => api('GET', `/lists/${list.id}/update`));
      if (!update) { await draw(); return; } // taken in or set aside meanwhile (another tab)
      const touched = update.items.filter((i) => i.card === 'updated').length, cards = update.items.filter((i) => i.noteId).length;
      fill(details,
        h('p', { class: 'small' }, `${cards || 'None'} of these words ${cards === 1 ? 'is' : 'are'} in your cards, and `,
          h('b', {}, `${plural(touched, 'card')} would be updated`),
          '. Cards you made or edited won’t change, and neither will your progress.'),
        changeTable(update.items));
    };
    const decide = async (button, ignore) => {
      if (ignore && !confirm(`Ignore this update to ${list.title}? You won’t be asked again until its next update.`)) return;
      try {
        const r = await withBusy(button, ignore ? 'Ignoring…' : 'Updating…', () => api('POST', `/lists/${list.id}/update`, { ignore }));
        toast(ignore ? 'Update ignored' : `${list.title} updated: ${plural(r.applied, 'word')} changed`);
      } catch (e) { problem(e.message); }
      await draw();
    };
    const u = f.update;
    const updateBox = !u ? null : h('div', { class: 'changed' },
      h('p', { class: 'small' }, h('b', {}, `${list.link ? 'This list has been updated' : `${list.source} has updated this list`}: `),
        [u.changed && `${plural(u.changed, 'word')} changed`, u.added && `${u.added} added`, u.removed && `${u.removed} removed`].filter(Boolean).join(', '),
        '. Your copy hasn’t changed yet.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: (e) => seeUpdate(e.target) }, 'See what would change'),
        h('button', { class: 'btn small primary', onclick: (e) => decide(e.target, false) }, 'Update the list'),
        h('button', { class: 'btn small quiet', onclick: (e) => decide(e.target, true) }, 'Ignore')),
      details);

    // The site of this list, or one its link now redirects to, has not been allowed: nothing is asked of it until you say so.
    const allow = async (site, button) => {
      if (!mayCheck(site)) return;
      try { await api('POST', '/lists/sites/allow', { site }); } catch (e) { problem(e.message); return; }
      await checkNow(button);
    };

    // The record of every change taken in or set aside, opened on request.
    const record = h('div');
    const history = !f.changesRecorded ? null : h('details', { ontoggle: async (e) => {
      if (!e.target.open || record.hasChildNodes()) return;
      fill(record, changeTable((await api('GET', `/lists/${list.id}/changes`)).changes, { past: true }));
    } }, h('summary', { class: 'muted small' }, `Past updates (${plural(f.changesRecorded, 'word')})`), record);

    const wordsADay = d.pace / d.cardsPerWord;
    // With the check on, the words it asks about are held back; only the others arrive by themselves.
    const held = f.placement ? f.toCheck : 0, arriving = f.waiting - held;
    const paceText = f.paused ? 'Paused: no new words arrive.'
      : !arriving && held ? 'You’ll get the remaining words as you check them.'
      : !f.waiting && !f.finish ? 'You’ve started every word on this list.'
      : !d.pace ? 'You won’t get new words because your daily limit is 0. You can change it in Settings.'
      : `At ${plural(d.pace, 'new card')} a day${d.shared ? ' (one limit for everything)' : ''}, about ${
        wordsADay >= 1 ? plural(Math.round(wordsADay), 'word') + ' a day' : 'one word every ' + Math.round(1 / wordsADay) + ' days'}`
        + (f.finish ? `: done around ${date(f.finish)}` : '') + (held ? ` (not counting the ${plural(held, 'word')} in your check).` : '.');

    // What the check will ask, said before you start it.
    const checkText = !f.placement || !f.waiting ? null : h('p', { class: 'small' },
      f.toCheck
        ? [h('b', {}, `${plural(f.toCheck, 'word')} to check`), ' that you may already know. ']
        : [h('b', {}, 'Nothing left to check. ')],
      f.assumedNew ? (f.assumedNew === 1 ? 'You’ll get the other word as a new card.' : `You’ll get the other ${f.assumedNew} words a few at a time.`) : null);

    return h('div', { class: 'wordlist' },
      h('div', {},
        h('div', { class: 'row' }, h('b', {}, list.title), h('span', { class: 'chip tag', title: 'Every card of this list carries this tag' }, 'tag: ' + f.tag)),
        h('div', { class: 'listbar', role: 'img', 'aria-label': `${f.solid} solid, ${f.cards - f.solid} more in your deck, ${f.waiting} waiting, of ${f.total}` },
          h('span', { class: 'solid', style: `width: ${percent(f.solid, f.total)}` }),
          h('span', { class: 'learning', style: `width: ${percent(f.cards - f.solid, f.total)}` })),
        h('p', { class: 'small' },
          h('b', {}, f.solid), ' solid · ', h('b', {}, f.cards - f.solid), ' more in your deck · ', h('b', {}, f.waiting), ` waiting, of ${f.total} words`,
          h('span', { class: 'muted', title: 'Solid words are ones you should remember for at least three weeks' }, ' ⓘ')),
        h('p', { class: 'muted small' }, `${plural(f.started7, 'word')} started in the last 7 days. `, paceText),
        replaced,
        updateBox,
        checkText,
        f.waiting ? checkSwitch(f.placement, (e) => change({ placement: e.target.checked }, e.target)) : null,
        f.waiting ? checkBox(f.paused, (e) => change({ paused: e.target.checked }, e.target),
          h('span', { title: 'You won’t get new words from this list, but you’ll keep reviewing the ones you have.' }, 'Pause this list')) : null,
        f.checkProblem ? h('div', { class: 'problem small' }, f.checkProblem,
          f.askSite ? [' ', h('button', { class: 'btn small', onclick: (e) => allow(f.askSite, e.target) }, `Allow ${f.askSite}`)] : null) : null,
        h('p', { class: 'muted small address' }, list.link ? ['From ', outsideLink(list.sourceUrl, list.sourceUrl)]
          : ['By ', outsideLink(list.sourceUrl, list.source), ', ', outsideLink(list.licenceUrl, list.licence), '. Meanings and levels written by AI'], `. Last checked for updates on ${dateTime(f.checkedAt)}.`),
        history),
      h('div', { class: 'row top end' },
        f.placement && f.toCheck ? h('a', { class: 'btn primary', href: '#/check/' + list.id }, `Start the check (${f.toCheck})`) : null,
        f.placement && f.assumedNew ? h('a', { class: 'btn' + (f.toCheck ? ' quiet' : ''), href: `#/check/${list.id}?rest=1`,
          title: 'Optional: also go through the words taken to be new, and set aside the ones you know' }, `Check the rest too (${f.assumedNew})`) : null,
        arriving ? more : null,
        f.tagId ? h('button', { class: 'btn', title: 'Review only the cards of this list', onclick: () => reviewTag(f.tagId, f.tag) }, 'Review') : null,
        h('button', { class: 'btn quiet', onclick: remove }, 'Remove')));
  }

  // "Check for updates now": asks the source at once, instead of waiting for the background check.
  let checkedNow = '';
  const checkNow = async (button) => {
    let d;
    try { d = await withBusy(button, 'Checking…', () => api('POST', '/lists/check')); } catch (e) { problem(e.message); return; }
    const said = d.lists.some((l) => l.fetched?.update || l.fetched?.checkProblem); // the list's own box says so
    checkedNow = said ? '' : 'No updates found.';
    await draw(d);
  };

  /** Once a list is stored: straight to the check, if you asked for it and your cards suggest there is anything to ask about. */
  async function added(list, placement) {
    if (!box.isConnected) return; // you went to another page while it downloaded: the list is there, and you stay where you are
    if (placement && list.toCheck) { toast(`${list.title} added: ${plural(list.toCheck, 'word')} to check`); location.hash = '#/check/' + list.id; return; }
    toast(placement ? `${list.title} added. None of its words look familiar from your cards.` : `${list.title} added`);
    await draw();
  }
  const link = listLink({ checkSwitch, added, changed: () => draw() }); // made once, so that what you typed stays while the lists are redrawn

  async function draw(given = null) {
    const d = given ?? await api('GET', '/lists');
    const have = d.lists.filter((l) => l.fetched);
    document.dispatchEvent(new CustomEvent('listnews', { detail: have.filter((l) => l.fetched.update).length })); // for the dot on "Discover" (app.js)
    fill(box,
      h('p', { class: 'muted small' },
        'Add a list and you’ll get a few of its words each day. The lists from A1 to B2 have the most common words at each level, or you can add your own from a link.'),
      aboutTheLists(),
      d.problem ? h('p', { class: 'problem small' }, d.problem) : null,
      have.length ? h('div', { class: 'row mt12' },
        h('button', { class: 'btn small', title: 'This also happens when you open the app',
          onclick: (e) => checkNow(e.target) }, 'Check for updates now'), h('span', { class: 'muted small' }, checkedNow)) : null,
      d.lists.map((l) => (l.fetched ? mine(l, d) : offer(l))),
      link.el);
    link.sites(d.sites);
  }

  return { el: box, draw };
}
