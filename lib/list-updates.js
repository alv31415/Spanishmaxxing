// When the source of a word list changes it: finding the change, showing what it would do, taking it in.
//
// This is the last of the three files of the word lists (see the top of lib/list-sources.js): it
// builds on the other two, and neither of them needs it.
import { createHash } from 'node:crypto';
import { openDb, tx } from './db.js';
import { addNoteTag } from './tags.js';
import { readLevel } from './spanishforge.js';
import { DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { ASK_ABOVE } from '../public/shared/limits.js';
import { LIST_UNREADABLE, offline } from '../public/shared/messages.js';
import { fetched, storeWords, listState, readyMade, IS_GUESS } from './wordlists.js';
import {
  isLink, sourceOf, download, downloadLink, readLinkListGently, siteAllowed, failedAt, problems, redirects, forgetProblems, deckNumber,
} from './list-sources.js';

// ---------- when the source changes a list ----------
// The author may correct a meaning, add a word or drop one after you fetched a list. The app keeps
// its own copy of the list, so nothing changes by itself. Three steps, each of them visible:
//
//   checkLists()        asks the source whether the file has changed since each list was fetched.
//                       The server does this in the background when the app is opened (server.js).
//                       A site you have not allowed (or no longer allow) is not asked.
//                       A changed file is downloaded and compared word by word with your copy; if
//                       they differ, the new version is put aside in word_lists.pending. Nothing
//                       else is touched: not your copy of the list, not a card.
//   listUpdate()        what taking that version in would do, word by word and card by card, for
//                       the page to show before you decide.
//   applyListUpdate()   takes it in (or ignoreListUpdate() sets it aside), and writes one row per
//                       changed word into list_changes: what the list said before and after, which
//                       card was affected, and what the card said before and after.
//
// What a change does to a card: a card a list made, still saying exactly what the list gave it, is
// brought up to date; a card you made or reworded yourself is never overwritten, and a card is never
// deleted. Schedules are not touched.

const CHECK_EVERY = 10 * 60 * 1000; // the source is asked at most this often, however often the app is opened
let checking = false;               // one check at a time

/** What a list says about a word, as one line for showing and for the record. */
const entryText = (w) => w.english + (w.notes ? ` (${w.notes})` : '');

/**
 * A short fingerprint of what a list says, to recognise an update you ignored. Only what diffList() compares
 * counts, and not the order. (A hash turns a text of any length into a short code: the same text always gives the same one.)
 */
const wordsPrint = (words) => createHash('sha256').update(JSON.stringify(words.map((w) => [w.key, w.spanish, entryText(w)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)))).digest('hex');

/** Nothing waits for this list any more. Keeps what its source said about the version seen, and the fingerprint of an update you ignored. */
const nothingWaits = (id, { etag, modified = '' }, ignored, db) => db.prepare("UPDATE word_lists SET etag = ?, modified = ?, ignored = ?, pending = '' WHERE id = ?").run(etag, modified, ignored, id);

/** How `words` differs from your copy of the list: [{ kind, key, before, after }]. */
function diffList(id, words, db) {
  const mine = new Map(db.prepare('SELECT key, spanish, english, notes FROM list_words WHERE list_id = ?').all(id).map((w) => [w.key, w]));
  const out = [];
  for (const after of words) {
    const before = mine.get(after.key);
    if (!before) out.push({ kind: 'added', key: after.key, before: null, after });
    else if (before.spanish !== after.spanish || entryText(before) !== entryText(after)) out.push({ kind: 'changed', key: after.key, before, after });
    mine.delete(after.key);
  }
  for (const [key, before] of mine) out.push({ kind: 'removed', key, before, after: null });
  return out;
}

/**
 * Asks the source whether its file has changed since each of your lists was fetched, and puts a changed
 * version aside. Returns how many lists have a change waiting that was found just now. Never throws for
 * a source that cannot be reached: being offline is ordinary, and the next check tries again.
 *   force   ask now, even if it was asked a moment ago (the page's "Check for updates now" button)
 *   get, getLink   replaceable, so the tests can play the source of the ready-made lists, and that of a linked one
 */
export async function checkLists({ get = download, getLink = downloadLink, now = Date.now(), force = false } = {}, db = openDb()) {
  if (checking) return 0;
  checking = true;
  // All levels come from one file, so lists that have the same version of it share one question, and one download.
  const answers = new Map();
  const ask = (url, etag) => {
    const question = `${url} ${etag}`;
    if (!answers.has(question)) answers.set(question, get(url, etag));
    return answers.get(question);
  };
  let found = 0;
  // If a backup replaces the deck while a source is being waited for, its answer was about the lists there
  // were. So after every wait the check looks whether the deck is still the same one, and ends if it is not.
  const deck = deckNumber();
  try {
    for (const { id } of db.prepare('SELECT id FROM word_lists ORDER BY added_at, id').all()) {
      const row = db.prepare('SELECT etag, modified, checked_at, pending, ignored FROM word_lists WHERE id = ?').get(id);
      const entry = sourceOf(id, db);
      if (!row || !entry || (!force && now - Math.max(row.checked_at, failedAt.get(id) ?? 0) < CHECK_EVERY)) continue;
      if (entry.link && !siteAllowed(entry.source, db)) continue; // listState() says so on the list
      const waiting = row.pending ? JSON.parse(row.pending) : null;
      // What the source said about the newest version seen: the one waiting, if there is one.
      const { etag, modified = '' } = waiting ?? row;
      // A source that says nothing about its versions can only be asked by downloading the whole file and
      // comparing it. That is done once a day at most, and when you press "Check for updates now".
      if (entry.link && !etag && !modified && !force && now - row.checked_at < DAY) continue;
      let answer;
      try { answer = await (entry.link ? getLink(entry.url, etag, modified) : ask(entry.url, etag)); } catch (e) {
        if (deck !== deckNumber()) break;
        failedAt.set(id, now);
        // It now leads to a site you never allowed: not followed, and the page offers to allow it.
        if (e.askTrust) { redirects.set(id, e.askTrust); problems.set(id, `Couldn’t check for updates. ${e.message}`); }
        // The source answered, only not with the file (it is gone, too large, behind a sign-in now), or its address is no longer one the app goes to.
        else if (e.answered || e.tooLarge || e.status === 400) problems.set(id, `Couldn’t check for updates. ${e.message}`);
        // Unreachable. The background check says nothing, being offline is ordinary; a check you asked for says so.
        else if (force) problems.set(id, offline(entry.source));
        continue;
      }
      if (deck !== deckNumber()) break;
      forgetProblems(id);
      db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, id);
      if (answer.unchanged) continue;
      let words;
      try { words = entry.link ? (await readLinkListGently(answer.text)).words : readLevel(answer.file, entry.level); } catch (e) {
        if (deck !== deckNumber()) break;
        // the address answers, but not with a word list: the source has moved or changed its format
        problems.set(id, entry.link ? `Couldn’t check for updates. ${e.message}` : LIST_UNREADABLE);
        console.error(`Word list ${id}: ${e.message}`);
        continue;
      }
      if (deck !== deckNumber()) break;
      // Above ASK_ABOVE words you are asked before adding a list, so one that has grown past it is not simply
      // offered as an update: an address that once held a word list may hold something else now.
      const had = db.prepare('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?').get(id).n;
      if (entry.link && words.length > ASK_ABOVE && had <= ASK_ABOVE) {
        problems.set(id, `This list has grown to ${words.length.toLocaleString('en')} words, so the update wasn’t offered. If you want it, remove the list and add it again.`);
        continue;
      }
      const diff = diffList(id, words, db);
      if (!diff.length) {
        // The same words as your copy (another level of the file changed, or a change was taken back): nothing waits.
        // A linked list keeps its author's order, so if only that changed, your copy follows: no word or card changes.
        const order = db.prepare('SELECT key FROM list_words WHERE list_id = ? ORDER BY position').all(id);
        if (entry.link && order.some((w, i) => w.key !== words[i].key)) tx(db, () => storeWords(id, words, db));
        nothingWaits(id, answer, '', db);
        continue;
      }
      // What you ignored, once more: a source that says nothing about its versions sends it at every check.
      if (row.ignored && row.ignored === wordsPrint(words)) { nothingWaits(id, answer, row.ignored, db); continue; }
      const count = (kind) => diff.filter((d) => d.kind === kind).length;
      const pending = { etag: answer.etag, modified: answer.modified ?? '', foundAt: waiting?.foundAt ?? now, added: count('added'), removed: count('removed'), changed: count('changed'), words };
      db.prepare('UPDATE word_lists SET pending = ? WHERE id = ?').run(JSON.stringify(pending), id);
      // (a source that gives no fingerprint: a new version is one with other words than the one waiting)
      if (!waiting || (answer.etag ? waiting.etag !== answer.etag : JSON.stringify(waiting.words) !== JSON.stringify(words))) found++;
    }
  } finally { checking = false; }
  return found;
}

/**
 * What a change of the list does to your card for one word: { noteId, card, cardBefore, cardAfter }.
 *   none     you have no card for it
 *   updated  a card a list made, still as the list gave it: it takes the new meaning. So does one with the
 *            dictionary's guess, when a ready-made list gains the word (`guess`)
 *   edited   a card a list made that says something else (you reworded it, or it is from another list): it is kept
 *   own      a card you made yourself: never changed by a list
 *   kept     the word is leaving the list, or another of your lists gives the card its text: the card stays as it is
 *   same     the card's text comes out the same
 */
function cardEffect(note, before, after, { elsewhere, guess }) {
  if (!note) return { noteId: null, card: 'none', cardBefore: '', cardAfter: '' };
  const as = (card, english = note.english) => ({ noteId: note.id, card, cardBefore: note.english, cardAfter: english });
  if (note.source !== 'list') return as('own');
  if (!after) return as('kept');
  if (!before && guess && note.english !== after.english) return as('updated', after.english);
  if (!before || before.english === after.english) return as('same');
  if (note.english !== before.english) return as('edited');
  return elsewhere ? as('kept') : as('updated', after.english);
}

/** Every changed word of the version put aside, with what it would do to your card. */
function changeItems(id, words, db) {
  const noteOf = db.prepare(`SELECT n.id, n.card_key AS key, n.english, n.source, ${IS_GUESS} AS guess FROM notes n WHERE card_key IN (?, ?) ORDER BY card_key = ? DESC LIMIT 1`);
  // A link is somebody's file, so it never rewords a card that says what another of your lists says: that card is the other list's.
  const said = db.prepare(`SELECT 1 FROM list_words w WHERE w.list_id != ? AND ? IN (w.key, w.also) AND w.english = ?`);
  return diffList(id, words, db).map((d) => {
    // as for a new card: where the list gives no English (any more), a ready-made list's goes before the dictionary's guess
    const better = d.after && isLink(id) ? readyMade(d.after, db) : undefined;
    const w = d.after ?? d.before, note = noteOf.get(d.key, w.also ?? '', d.key);
    return {
      kind: d.kind, key: d.key, spanish: w.spanish,
      before: d.before ? entryText(d.before) : '', after: d.after ? entryText(d.after) : '',
      guessed: Boolean(d.after?.guessed && !better), // the card would say "check"
      ...cardEffect(note, d.before, better ? { ...d.after, english: better.english } : d.after, {
        elsewhere: Boolean(note && isLink(id) && said.get(id, note.key, note.english)), guess: Boolean(note?.guess) && !isLink(id),
      }),
    };
  });
}

/** The change waiting for a list, for the page: { foundAt, items } (see cardEffect for an item's `card`), or null. */
export function listUpdate(id, db = openDb()) {
  const row = fetched(id, db);
  if (!row.pending) return null;
  const pending = JSON.parse(row.pending);
  return { foundAt: pending.foundAt, items: changeItems(id, pending.words, db) };
}

/** What taking the waiting version in and setting it aside have in common: both write every changed word to the record, and then nothing waits any more. */
function settleUpdate(id, now, db, applied, work) {
  const row = fetched(id, db);
  if (!row.pending) throw httpError(409, 'No update is waiting for this list.');
  const pending = JSON.parse(row.pending);
  const items = tx(db, () => { // all of it or none of it
    const items = changeItems(id, pending.words, db); // worked out before anything is written
    work(items, pending.words, row);
    const ins = db.prepare(`INSERT INTO list_changes(list_id, ts, applied, kind, key, spanish, before, after, note_id, card, card_before, card_after)
                            VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const i of items) {
      const [card, cardAfter] = applied ? [i.card, i.cardAfter] : [i.noteId ? 'kept' : 'none', i.cardBefore];
      ins.run(id, now, applied ? 1 : 0, i.kind, i.key, i.spanish, i.before, i.after, i.noteId, card, i.cardBefore, cardAfter);
    }
    nothingWaits(id, pending, applied ? '' : wordsPrint(pending.words), db);
    return items;
  });
  return { applied: applied ? items.length : 0, list: listState(id, now, db) };
}

/** Takes the waiting version in: your copy of the list becomes the new one, and the cards that follow the list are brought up to date. */
export const applyListUpdate = (id, now = Date.now(), db = openDb()) => settleUpdate(id, now, db, true, (items, words, row) => {
  storeWords(id, words, db);
  for (const i of items) {
    // the "check" mark follows the meaning: it goes when the list gives a real one in place of the dictionary's
    if (i.card === 'updated') db.prepare('UPDATE notes SET english = ?, needs_check = ? WHERE id = ?').run(i.cardAfter, i.guessed ? 1 : 0, i.noteId);
    if (i.kind === 'added' && i.noteId) addNoteTag(i.noteId, row.tag, db); // a card you had for a word the list gained joins the list
  }
});

/**
 * Sets the waiting version aside: your copy and your cards stay as they are. If the source changes again
 * later, the comparison is with your copy, so what you set aside is offered again together with the new change.
 */
export const ignoreListUpdate = (id, now = Date.now(), db = openDb()) => settleUpdate(id, now, db, false, () => {});

/** The record of a list's changes, newest first. `noteId` is only given while that card still exists. */
export const listChanges = (id, db = openDb()) => db.prepare(`
  SELECT c.id, c.ts, c.applied, c.kind, c.spanish, c.before, c.after, c.card, c.card_before AS cardBefore, c.card_after AS cardAfter,
         (SELECT n.id FROM notes n WHERE n.id = c.note_id) AS noteId,
         -- a word that was no card when the change was recorded may have become one since: the record links to it
         CASE WHEN c.note_id IS NULL THEN (SELECT n.id FROM notes n WHERE n.card_key = c.key) END AS cardSince
  FROM list_changes c WHERE c.list_id = ? ORDER BY c.id DESC LIMIT 1000`).all(id).map((c) => ({ ...c, applied: Boolean(c.applied) }));
