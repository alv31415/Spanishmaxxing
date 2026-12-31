# Spanishmaxxing

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

A personal Spanish flashcard app for English speakers: spaced repetition, stress colours, word origins, help with words that look alike, and conjugation practice. It runs entirely on your own computer.

It is the Spanish sibling of [Mandarinmaxxing](https://github.com/alv31415/Mandarinmaxxing).

[![A one-minute tour: adding a word, reviewing it, practising verbs and finding new words](docs/demo.gif)](docs/demo.mp4)

*A one-minute tour of Spanishmaxxing. Click it for the sharper video.*

## Install

You need no programming knowledge. The first run needs an internet connection.

Installing and running are two separate steps. This section gets the app onto your computer; [Run the app](#run-the-app) below starts it, and works the same however you installed.

There are two tracks for installing. They give you the same app; the difference is how you get later versions.

| | Track 1: with git | Track 2: plain files |
|---|---|---|
| You need beforehand | git | nothing |
| Getting a later version | `git pull` | run the install command again, or download the ZIP again |
| Suits you if | you want updates to be one short command, or you plan to change the code | you just want to use the app |

**Why git makes updating easy.** `git clone` downloads more than the app's files: it also keeps a hidden `.git` folder holding the project's history and the address it came from. Because of that, `git pull` can ask GitHub "what has changed since my copy?" and apply only those changes. A ZIP or a plain download is a snapshot: it has no memory of where it came from or which version it is, so the only way to update it is to fetch the whole thing again.

On either track, your cards (`data/`) and your API key (`.env`) are never part of a download or an update, so updating cannot overwrite them. If a new version says its dictionary changed, delete `data/reference.db` before opening the app with `start.command`, which builds it again.

### Track 1: with git (updates with `git pull`)

You need **git**. Check with `git --version` in a terminal; if it is missing, get it from <https://git-scm.com/downloads> (on a Mac, typing `git --version` offers to install it).

**The easy way (Mac or Linux):** let the install script prepare everything else, which takes a few minutes.

```bash
git clone https://github.com/alv31415/Spanishmaxxing.git
cd Spanishmaxxing
bash install.sh
```

**By hand (Mac, Windows or Linux):** install **Node.js 24 or newer** from <https://nodejs.org> first (download button, open the installer, "Continue" throughout; `node --version` must then print `v24` or higher), then:

```bash
git clone https://github.com/alv31415/Spanishmaxxing.git
cd Spanishmaxxing
npm install
npm run setup     # builds the dictionary: about 100 MB to download, then under a minute, once
```

Windows is untested.

**To update later**, close the app and, in its folder:

```bash
git pull
bash install.sh     # in case the new version needs something more; on Windows, npm install
```

The `curl` command of track 2 does the same if you run it inside this folder.

Your database is brought up to date by itself the next time the app starts.

### Track 2: plain files (no git)

**One command (Mac or Linux).** Open the Terminal (on a Mac: `Cmd+Space`, type "Terminal", Enter), paste this and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Spanishmaxxing/main/install.sh | bash
```

It downloads the app's files into the `Spanishmaxxing` folder of your user and prepares everything it needs, which takes a few minutes.

To choose another folder, name it with `SPANISH_DIR` (it must be empty or not exist yet). It can be a full path, a path relative to where you run the command, or start with `~`:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Spanishmaxxing/main/install.sh | SPANISH_DIR="$HOME/Documents/Spanishmaxxing" bash
```

**No terminal at all (Mac).** On the project's GitHub page press the green **Code → Download ZIP** button and unzip the file (double-click). Put the folder wherever you like, for example in Documents. That is all: there is no install step, because the launcher prepares whatever is missing the first time you run the app.

**To update later:**

- If you installed with the command, close the app and run the same command again (with the same `SPANISH_DIR`, if you used one). It replaces the app's files with the newest ones, and reinstalls the libraries if the new version needs other ones. The download is checked before anything is replaced, so a connection that drops half-way changes nothing. Inside the app's own folders (`lib`, `public` and so on) everything is replaced, so keep files of your own elsewhere. When it finishes, open the app again: one left open keeps running the old version.
- If you downloaded the ZIP, download and unzip it again, then copy your `data` folder and the `.env` file (if there is one; Finder shows it with `Cmd+Shift+.`) from the old folder into the new one before opening it.

### What the install script and the launcher do

[`install.sh`](install.sh) is about 150 commented lines, which you can read before running. It does four things and skips any that are already done:

1. **Downloads or updates the app's files**, only when it is run through the `curl` command of track 2. If the folder came from `git clone`, it updates it with `git pull`. Run as `bash install.sh`, it skips this step.
2. **Node.js 24**, the program that runs the app. If you have no suitable one, it downloads the official one (about 50 MB) from <https://nodejs.org>, checks that the download matches the published checksum, and puts it in `.node/` inside the app's folder.
3. **The app's libraries** (`npm install`): the libraries that talk to Claude, OpenAI and Gemini, in `node_modules/`. Only the optional AI features need them.
4. **The dictionary** (`npm run setup`): two open datasets, about 100 MB, built into `data/reference.db`.

It does not open the app, asks for no administrator password and installs nothing outside that folder: to uninstall, delete the folder (your cards are in it too). If it stops halfway, run `bash install.sh` inside the folder to carry on.

**The launcher** (`start.command`) installs whatever is missing, then starts the app and opens it in your browser. On later runs it only starts the app, unless an update (a `git pull`, a new ZIP) asks for other libraries than the ones installed: it then installs those first. Without internet it gives up on that after a couple of seconds and opens the app anyway.

## Run the app

There are two ways to start the app. Which one you use has nothing to do with how you installed it.

**Double-click `start.command`** in the app's folder (Mac), or run `./start.command` in a terminal (Mac or Linux).

- A Terminal window opens and the app appears in your browser at <http://localhost:4757>. Leave the window open while you use the app; close it to switch the app off.
- The first time, macOS blocks the file because it comes from the internet. Close the warning, open **System Settings → Privacy & Security**, scroll down and press **Open Anyway**. (On macOS 14 or older: right-click the file → **Open** → **Open**.)
- If something is missing (Node.js, the library, the dictionary), it downloads it first. After a ZIP download that is everything, so the first start takes a few minutes.

**Or run `npm start`** in a terminal, in the app's folder, then open <http://localhost:4757> yourself. Stop the app with `Ctrl+C`.

- This needs Node.js installed on your system, which is the case if you got it from <https://nodejs.org> or already had it.
- If the install script downloaded Node.js for you, it lives inside the app's folder (`.node/`), and your terminal does not know the `npm` command. Use `start.command` in that case.

### First steps

You start with an empty deck. The welcome screen offers 18 example cards to try the app with, or you can add your own on the **Add** page, or fetch a ready-made [word list](#word-lists) on **Discover**. The **?** link in the header lists the keyboard shortcuts.

### Optional: AI features

An AI can draft translations, explain how a sentence works, write example sentences for a word, suggest related words, and retell a word's recorded origin as a short story. Without one the app still works fully from the dictionary. There are two ways to use it:

- **Any chatbot, no API key.** On the **Discover** page, press **Copy prompt**, paste it into ChatGPT, Claude, Gemini or any other chatbot, and paste its answer back. This covers word suggestions only. The prompt includes up to 150 of your cards (up to 180 when the ideas are for one tag).
- **An API key**, which does everything in one click. You pay the provider for what you use; a ChatGPT or Claude subscription does not normally cover it. In **Settings → AI**, choose Claude, OpenAI or Gemini, paste your key and press **Save key**. It works straight away. You can save a key for each and switch between them, and change the model.

| AI | Where to create a key |
|---|---|
| Claude | <https://platform.claude.com> |
| OpenAI | <https://platform.openai.com/api-keys> |
| Gemini | <https://aistudio.google.com/apikey> |

Keys are kept only on your computer, in the `.env` file of the app folder, which git ignores; keep that file private. (You can also create it by hand from `.env.example`.)

**When the AI is asked.** Only when you press a button. What it wrote is saved, so opening the same card, word or sentence again shows it for free, even after you switch to another AI. If you would rather have a word's story and a sentence's explanation appear by themselves, tick **Settings → Ask the AI as soon as I open a word or a sentence**; each new one is then a small paid request.

On **Discover**, open **What are you interested in?** to steer the suggestions ("cooking, a trip to Mexico"), or to rewrite the instructions the AI gets.

**Telling the AI what you think.** Under an AI suggestion, the AI's example sentences, the story of where a word comes from and a sentence explanation there are two thumbs: 👍 and 👎, with room to say why ("too basic", "shorter and funnier").

- What you say is told to the AI the next time it writes that kind of thing, so it adapts to your taste.
- After a 👎 on a story or an explanation, **Write it again** asks for a new one that fixes what you criticised. The new one is shown in its place with three choices: **Keep this**, **Another**, or **Go back to the previous one**, so a rewrite that turns out worse costs you nothing but the request. A 👎 on a suggestion also dismisses it.
- Stories and explanations already saved do not change, and no extra requests are made: an opinion only travels with requests the app was going to make anyway.
- **Settings → What you told the AI** lists every opinion, with a button to remove it, and under them the exact text the AI is sent because of them.

## What it does

- **Stress colours.** The stressed syllable of each word is coloured, and the colour says how far it is from the end: aguda (can**ción**), llana (se**ma**na), esdrújula (**miér**coles) or sobresdrújula (**dí**gamelo). Press `s` to split words into syllables.
- **Word origins.** Click any word in a breakdown to see where it comes from and which words share its origin: *miércoles* is the day of Mercury, and leads to the other days. Origins come from Wiktionary, with a link to the entry.
- **Pages stay as you left them.** Look at another page in the middle of a card, or open a card from a search, and come back: the card, the search, the tag and the scroll position are still there.
- **Typing mode shows your mistake.** What you typed stands under the answer, with the wrong letters, the missing ones and the accents marked.
- **Listening cards.** Hear the word, type what you heard. Off to start with; one box in Settings gives every card you have a listening card. An answer that sounds right but is spelled differently (*vaca*, *baca*) is told apart from a wrong one.
- **Lookalikes.** *hambre* and *hombre*, *cansado* and *casando*, *semana* and *mañana*: when a card resembles one you have already studied, the two are shown together with the answer. In typing mode, a wrong answer that is really another word is remembered as a mix-up. Two lookalikes are never met for the first time on the same day. Settings can switch the box and this rule off.
- **In context.** A word learned alone is recognised alone. So a card's page, and the answer side in a review, show sentences that use the word, in any form: *duermo* and *dormí* count for *dormir*. They are longer cards of your own and lines of your texts, found by themselves. With an AI set up, a button asks for three short sentences showing the word's different uses (*llevar gafas*, *llevar una caja*, *llevo dos años aquí*), built mostly from words you have; they are saved with the card. A card that is a sentence itself (more than four words) shows the longer cards and lines that hold the whole sentence, if there are any, and has no button.
- **How a sentence works.** Under the breakdown of a phrase, the app explains why it is built that way: why *me gusta el café* is “coffee pleases me”, or why *cuando llegues* needs the subjunctive. It knows about 35 common patterns offline; with an AI set up, a button gets an explanation of that very sentence, with the job of every word.
- **How it is said.** Click a word, or break down a card, to see which of its letters are not said the way they look: the silent *h* of *hola*, the *ll* of *calle*, the *c* of *gracias*. Sounds are those of Spain, with a note where Latin America differs.
- **Conjugation by pattern.** Each new pattern is taught first, with its rule and one verb in full; “Show the rule” brings that back during a question. The Practise grammar page schedules patterns (e → ie in the present, new stems in the preterite), so each time one comes due it can use a different verb. Questions are sentences with a gap when the dictionary has one. It also drills *ser* or *estar* and *por* or *para*.
- **Spain, with Latin America on the side.** The app teaches the Spanish of Spain. Switch on *Show Latin American words* in Settings to see that a *coche* is a *carro* or an *auto*, and where. It covers about 100 common words. Every verb table can be switched to Latin America, with *ustedes* instead of *vosotros*.

| Page | What it is for |
|---|---|
| **Review words** | Study the cards that are due. `Space` flips, `1`–`4` grade, `u` undoes, `t` switches typing mode, `s` syllables, `b` breakdown, `p` plays the sound (`↑` while typing on a listening card). |
| **Practise grammar** | Verbs by pattern, *ser/estar*, *por/para*. Works without any cards. |
| **Cards** | Search (accents not needed), open, edit, delete and tag your cards. |
| **Add** | Type a word or phrase; see its breakdown, its article, false friends and lookalikes; save it. Or [add many at once from a file](#many-cards-from-a-file). |
| **Texts** | Learn a passage by heart. Paste a poem, song or dialogue, one line per row, and save: each line becomes a card, and "what comes next" cards show you the lines before and ask for the following one. |
| **Discover** | Ready-made [word lists](#word-lists) from A1 to B2, and what to learn next: relatives of words you have, common words, and ideas from an AI, shaped by your interests. |
| **Stats** | Activity, minutes studied today, words you mix up, weakest patterns, where your words come from. |
| **Settings** | New cards per day (separately for your own cards, word lists and texts), directions, listening cards, light or dark, the colours of the app (five sets, or any colours of your own, also for the stress), sound, the "Easy to mix up" box, Latin American words, which tenses to practise, and backups: download one, or upload it. |

### Many cards from a file

At the bottom of **Add**, drop or choose a CSV file: a table saved as text, one card per line, which any spreadsheet can save ("Save as → CSV").

```
Spanish,English,Notes,Tags
el paraguas,umbrella,,weather
echar,"to throw, to pour",echar de menos: to miss,verbs
¿Qué tal?,How are things?,,
```

- **The first line names the columns.** Only **Spanish** (or `Español`, `Palabra`, `Word`) is needed. **English** (or `Inglés`, `Meaning`, `Translation`), **Notes** and **Tags** (several separated by `;`) are optional, in any order; other columns are ignored. Without such a line the columns are taken in order: Spanish, English, notes.
- **You see everything first.** The app shows each row as it read it, how many cards would be added, and every row it would not add, with the reason: you already have the card, it is repeated in the file, or it is not a card. Nothing is stored until you press **Add**, and then all the cards are added or none.
- **Missing English comes from the dictionary.** That is a guess, so the card says to check it.
- **The Spanish is kept as written.** *gato* does not become *el gato*, so put the article in the file. If you have a card that differs only by its article, the preview points it out.
- **They are ordinary cards of your own**, and come up in Review under your daily limit. You can give them all a tag before adding.
- Semicolons or tabs between the fields work too, and so do the older ways Excel stores accents on Windows and on a Mac.

The app shows what a file holds, but cannot vouch for what someone else wrote in it: read the preview. Above 20,000 new cards it asks once more, and a file larger than 20 MB is not read (both numbers are in `public/shared/limits.js`).

### Word lists

**Discover** offers four ready-made lists, A1, A2, B1 and B2: about 4,650 words and set phrases with short meanings, by [SpanishForge](https://github.com/SpanishForge/phrases-data). The app does not come with these words. Pressing **Fetch** downloads them (0.4 MB) and stores the level you chose on your computer.

- **A few words a day.** Fetching makes no cards by itself. Each day the app turns just enough of the list's words into cards to fill the daily limit, most common word first. A list of 1,000 words never lands in your deck at once.
- **A limit of their own.** List cards have their own "new cards per day" in Settings (10 to start with, about 5 words a day), separate from the limit for your own cards. Texts you learn by heart have a third limit (6 to start with, about 2 lines a day). One switch puts everything under a single limit instead.
- **A pace, not a cap.** **More now** turns the next ten words into cards on the spot, as often as you like. You can start another list at any time, or pause one.
- **Every card of a list carries its tag** (A1, for example), so **Review words** can show that list alone. A word you already have as a card is not duplicated: it gets the tag.
- **Check what I already know first** (optional). The app asks only about words you have probably met: words in your cards, and their relatives. You guess, see the answer and say whether you knew it. A word you knew comes back once in about three weeks, to confirm; one you did not becomes a new card.
- **When the source changes a list.** Opening the app asks SpanishForge whether its file has changed. If your list is affected, a dot appears on **Discover**, which shows every changed word and what it would do to your card. Nothing is taken in until you press **Update the list**; **Ignore** sets the change aside. A card you made or reworded is never overwritten, no card is deleted, and everything is kept in a record.
- **Removing a list** keeps the cards it made.

**How far to trust them.** The meanings and levels were written by AI models, and checked by another company's model. No teacher or institution stands behind them, and the levels are not official.

- Before they were added here, all 4,700 entries were read through (also by an AI). Of the 1,412 words that are on a British school list too, 99% shared a meaning with it. Compared with the syllabus of the Instituto Cervantes, nine words in ten are within one level of where it puts them.
- Expect the occasional odd entry (edit the card: your wording stays), and gaps: *diccionario* and *bocadillo* are missing, for example.
- How common a word is comes from film subtitles, so the higher lists have more crime and war than a textbook, and a few vulgar or sexual words.
- Words more usual in Latin America (*el jugo*, *el celular*) come only with **Settings → Show Latin American words** on.

## Try changes safely

`npm run sandbox` starts a second copy at <http://localhost:4758> with its own cards. It can run next to the real app.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time) |
| `npm run sandbox -- --reset` | An empty deck, as a new user sees the app |
| `npm run sandbox -- --copy` | A fresh copy of your real deck |
| `npm run sandbox -- --no-ai` | The AI switched off for this run; combine it with the others |

The sandbox uses your real API keys, and so your real credits, unless you add `--no-ai`. `npm test` runs the automated tests; they use a temporary deck and never contact an AI. They do not use the internet either. They do need the dictionary, so start the app once first (or run `npm run setup`).

## Troubleshooting

- **No translations, origins or suggestions appear.** The dictionary is missing. Stop the app, run `bash install.sh` in its folder, start it again.
- **macOS will not open `start.command`.** See the note on the first start under [Run the app](#run-the-app). This is needed once.
- **`node: command not found` after using the installer.** The installer put Node.js inside the app's folder, not on your system. Open the app with `start.command`.
- **An error mentions `node:sqlite`.** Your Node.js is too old. Run `bash install.sh`, then open the app with `start.command`, or install version 24 or newer yourself.
- **"Port 4757 is already in use", or "another program is using port 4757".** The app is probably open already: try <http://localhost:4757>. Otherwise close the other copy or program, or use another port: `PORT=4800 npm start`.
- **No sound, or a voice you do not like.** On a Mac the app uses the voice Mónica. If it is missing, or you want a more natural version, download it (look for "Enhanced") under System Settings → Accessibility → Spoken Content; the app then picks the best one. On other computers the browser's Spanish voice is used, if it has one.

## Your data

Everything you create lives in `data/user.db`. **To back up, press "Download a backup" in Settings**: it saves a complete copy of your deck as one file in your Downloads folder. Do not copy `data/user.db` by hand instead: the database keeps its latest changes in a second file beside it (`user.db-wal`), so the main file alone can be missing recent work. **To put a backup back, press "Upload a backup"** and choose the file. You see what it holds before anything changes. It replaces your deck; the deck it replaces is kept in `data/earlier/` (the last five are), and the same page brings it back. This is also how to move to another computer. The backup holds your settings, but not your AI keys or the colours chosen under Look. `data/reference.db` and `data/raw/` can always be rebuilt with `npm run setup`.

See [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) for a guided tour of the code.

## Feedback

Found something that does not work, or have an idea for the app? Both are welcome.

- **With a GitHub account:** [open an issue](https://github.com/alv31415/Spanishmaxxing/issues/new/choose) and pick "Something is not working" or "I have an idea". The **?** page in the app has buttons that do the same and fill in which version you are running.
- **Without a GitHub account:** fill in [this short form](https://forms.gle/xEZEFmLiTAadQX6r9). Only the author sees the answers.
- The app sends nothing about you: no error reports and no usage statistics. (If you fetched a word list, it asks GitHub, where the list is kept, whether the file has changed.) What you write in an issue is public.

## Build your own

This project is meant as a base, not only as a finished app. Fork it, change it, and build your own app from it: for another language, another subject, or the same one done your way. You do not need to ask.

- [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) explains the whole code base for someone new to it, and ends with where to change what.
- There is no framework and no build step: plain JavaScript files, one database file, and a handful of packages that only the optional AI features use.
- This app is itself an example: it started as a copy of [Mandarinmaxxing](https://github.com/alv31415/Mandarinmaxxing), with the Chinese-specific parts replaced by Spanish ones.
- `npm run sandbox` gives you a copy of the app with its own deck to try changes on, and `npm test` tells you whether you broke something.
- In your fork, point the feedback buttons at your own repository: change `REPO` in [public/shared/feedback.js](public/shared/feedback.js).

The [licence](LICENSE) allows all of this; keep the copyright notice and the licence text in your copy.

## Licence

This project is released under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE): MIT-style permissions for everyone except Anthropic, PBC and its affiliates. It is source-available, not an OSI-approved open source licence.

The reference data is downloaded by `npm run setup`, is not part of this repository, and keeps its own licences:

- [Wiktionary](https://en.wiktionary.org) (CC BY-SA 4.0), as extracted by [kaikki.org](https://kaikki.org/dictionary/Spanish/): meanings, origins, conjugations, examples
- [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (CC BY-SA 4.0): how common each word is, from film subtitles ([OpenSubtitles](https://www.opensubtitles.org) 2018, through [OPUS](https://opus.nlpl.eu))

The word lists are downloaded only when you fetch one, and are not part of this repository either:

- [SpanishForge phrases-data](https://github.com/SpanishForge/phrases-data) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)): the words, levels and meanings of the lists on **Discover**, written with AI. Their order comes from FrequencyWords (CC BY-SA 4.0, above). Changes made here:
  - nouns get their article, and questions their question marks
  - a verb and its *-se* form share one card
  - twelve spellings that are two words (*el cura*, *la cura*) become two cards each, with meanings written for this app
  - one misspelt meaning is corrected
  - words more usual in Latin America are marked, and left out unless you ask for them

  If you pass on cards made from these lists, the same licence applies to them: name SpanishForge, say what was changed, and share under CC BY-SA 4.0.
