# Spanishmaxxing

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

A personal Spanish flashcard app for English speakers: spaced repetition, stress colours, word origins, help with words that look alike, and conjugation practice. It runs entirely on your own computer.

It is the Spanish sibling of [Mandarinmaxxing](https://github.com/alv31415/Mandarinmaxxing).

[![A two-minute tour of every page: reviewing, practising grammar, your cards, adding a word, texts, word lists and new words, stats, and choosing your colours](docs/demo.gif)](docs/demo.mp4)

*A two-minute tour of Spanishmaxxing, page by page. Click it for the sharper video.*

## Install

You need no programming knowledge. The first run needs an internet connection.

There are two ways to install the app:

| | With git | Without git |
|---|---|---|
| To update | `git pull` | Run the install command again, or download the ZIP again |
| Best if | you want quick updates or plan to change the code | you just want to use the app |

Updating never touches your cards (`data/`) or your API keys (`.env`). If a new version says its dictionary has changed, delete `data/reference.db` and open the app with `start.command` to rebuild it.

### With git

You need **git**. Check with `git --version` in a terminal; if it is missing, get it from <https://git-scm.com/downloads> (on a Mac, typing `git --version` offers to install it).

**Mac or Linux:** this takes a few minutes.

```bash
git clone https://github.com/alv31415/Spanishmaxxing.git
cd Spanishmaxxing
bash install.sh
```

**By hand (Mac, Windows or Linux):** install [Node.js](https://nodejs.org) 24 or newer, then run:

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

### Without git

**One command (Mac or Linux).** Open the Terminal (on a Mac: `Cmd+Space`, type "Terminal", Enter), paste this and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Spanishmaxxing/main/install.sh | bash
```

This installs the app in a `Spanishmaxxing` folder in your home folder, and takes a few minutes. To install it somewhere else, set `SPANISH_DIR` to a new or empty folder:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Spanishmaxxing/main/install.sh | SPANISH_DIR="$HOME/Documents/Spanishmaxxing" bash
```

**No terminal (Mac).** On GitHub, press **Code → Download ZIP**, unzip the file and put the folder wherever you like. The app finishes installing the first time you open it.

**To update later:**

- **If you used the command:** close the app and run the same command again, with the same `SPANISH_DIR` if you set one. This replaces everything in the app's own folders, such as `lib` and `public`, so don't keep your own files there.
- **If you downloaded the ZIP:** download it again, then copy your `data` folder and `.env` file from the old folder to the new one. On a Mac, press `Cmd+Shift+.` to see `.env`.

### What the install script and the launcher do

[`install.sh`](install.sh) does the following, skipping anything that's already done:

1. Downloads or updates the app (only when run with `curl`).
2. Downloads [Node.js](https://nodejs.org) 24 (about 50 MB) if you don't have a recent enough version, and verifies its checksum.
3. Installs the libraries for the optional AI features.
4. Downloads two open datasets (about 100 MB) and builds the dictionary from them.

Everything goes in the app's folder, and it never asks for your password. If it stops halfway, run `bash install.sh` to continue. To uninstall, delete the folder. This also deletes your cards, so download a backup first if you want to keep them.

`start.command` installs anything that's missing, then opens the app in your browser.

## Run the app

**Double-click `start.command`** in the app's folder (Mac), or run `./start.command` in a terminal (Mac or Linux).

- The app opens in your browser at <http://localhost:4757>. Keep the Terminal window open while you use it, and close it to stop the app.
- The first time, macOS will block the file. Close the warning, go to **System Settings → Privacy & Security**, scroll down and press **Open Anyway**. (On macOS 14 or older, right-click the file and choose **Open**.)
- If you downloaded the ZIP, the first start takes a few minutes.

**Or run `npm start`** in a terminal, in the app's folder, then open <http://localhost:4757> yourself. Stop the app with `Ctrl+C`.

This only works if you installed Node.js yourself. If the install script did it for you, use `start.command`.

### First steps

Start with the 18 example cards, add your own on the **Add** page, or get a [word list](#word-lists) from **Discover**. Press **?** in the header for help and keyboard shortcuts.

### Optional: AI features

The app works without AI, but with it you can also get translations, sentence explanations, example sentences, word suggestions and the stories behind words. There are two ways to use it:

- **Any chatbot, without a key.** On **Discover**, press **Copy prompt**, paste it into any chatbot, and paste the answer back. This only covers word suggestions. The prompt includes up to 150 of your cards (180 when you ask about one tag).
- **An API key, for everything.** In **Settings → AI**, choose Claude, OpenAI or Gemini and paste your key. A ChatGPT or Claude subscription usually doesn't include one.

| AI | Where to create a key |
|---|---|
| Claude | <https://platform.claude.com> |
| OpenAI | <https://platform.openai.com/api-keys> |
| Gemini | <https://aistudio.google.com/apikey> |

Your keys are saved in the `.env` file in the app's folder. Don't share this file.

The AI is only used when you press a button, and its answers are saved so you don't pay for them twice. To get explanations automatically, turn on **Explain words and sentences automatically** in **Settings → AI**.

To get more relevant suggestions, add your interests under **What are you interested in?** on **Discover**.

**Feedback.** Use 👍 and 👎 on anything the AI writes, and add a reason if you like ("too basic", "shorter and funnier"). It will take this into account next time. After a 👎 on a story or an explanation, you can ask for a new version, and go back to the old one if you prefer it. You can see and remove your feedback in **Settings → AI**.

## What it does

- **Stress colours.** See at a glance which syllable is stressed: can**ción**, se**ma**na, **miér**coles, **dí**gamelo. Each colour is a different stress pattern.
- **Word origins.** Find out where a word comes from and what it's related to. *Miércoles* is the day of Mercury, and leads you to the other days of the week.
- **Typing mode.** Type your answer and see exactly which letters or accents you got wrong.
- **Listening cards.** Hear a word and type it. You can turn these on in Settings.
- **Lookalikes.** Words like *hambre* and *hombre* are shown side by side so you stop mixing them up. The app also remembers the ones you've confused before.
- **Words in context.** See each word in sentences from your other cards and texts, in any form (*duermo* and *dormí* for *dormir*). An AI can write more.
- **Sentence explanations.** Learn why it's *me gusta el café*, or why *cuando llegues* needs the subjunctive. The app explains about 35 common patterns offline, and an AI can explain any sentence word by word.
- **Pronunciation.** See which letters aren't pronounced as you'd expect, like the silent *h* in *hola* or the *c* in *gracias*, with notes on Latin America.
- **Grammar practice.** Learn a verb pattern, then practise it with different verbs. Also covers *ser* or *estar* and *por* or *para*.
- **Spain and Latin America.** The app teaches the Spanish of Spain, but can also show you that a *coche* is a *carro* in Mexico and an *auto* in Argentina, for about 100 common words. Verb tables can be switched to *ustedes*.
- **Works without a mouse.** Reach every button, link and box with Tab. Enter opens a link or presses a button, space also presses buttons, and Esc closes the side panel. Review also has its own shortcuts, listed on the Help page (**?** in the menu).

| Page | What it's for |
|---|---|
| **Review words** | Study the cards that are due. A review is there from 04:00 on the day it's due. |
| **Practise grammar** | Practise verbs, *ser* or *estar*, and *por* or *para*. |
| **Cards** | Search, edit and tag your cards. |
| **Add** | Add a word or phrase, or [import a file](#many-cards-from-a-file). |
| **Texts** | Learn a poem, song or dialogue by heart, line by line. |
| **Discover** | Get [word lists](#word-lists) from A1 to B2 or from a link, and suggestions for what to learn next. |
| **Stats** | See your progress, the words you mix up and where your words come from. |
| **Settings** | Change your daily limits, card types, colours, sound and AI, and back up your cards. |

### Many cards from a file

On **Add**, you can import a CSV file with one card per line. Any spreadsheet can save one (**Save as → CSV**).

```
Spanish,English,Notes,Tags
el paraguas,umbrella,,weather
echar,"to throw, to pour",echar de menos: to miss,verbs
¿Qué tal?,How are things?,,
```

- **Columns.** Only **Spanish** is required. **English**, **Notes** and **Tags** (separated by `;`) are optional and can be in any order. If there are no column names, the app assumes Spanish, English, notes.
- **Preview.** You'll see which cards will be added, and why any will be skipped, before you confirm. It also points out lines with more fields than the file has columns. That usually means a meaning has a comma in it and needs double quotes around it, as in the third line above.
- **Missing translations** come from the dictionary, and are marked for you to check. The article counts: *el cura* is "priest", *la cura* is "cure". If the dictionary knows none of the words, the translation is left empty.
- **Articles aren't added for you,** so write *el gato* if that's what you want on the card.

Files can be up to 20 MB.

### Word lists

**Discover** has four lists, A1, A2, B1 and B2, with about 4,650 words and phrases by [SpanishForge](https://github.com/SpanishForge/phrases-data).

- **A few words a day.** You'll get new words from a list each day, starting with the most common: about 5 a day, which you can change in Settings. Press **More now** to add ten more.
- **Tags.** Each card is tagged with its list, so you can review a list on its own. The tag belongs to the list: if you already use a tag called A1 for other cards, rename it before adding that list.
- **Skip what you know.** With **Check what I already know first**, the app shows you words you've probably met. The ones you know are set aside, and come back once in about three weeks to make sure.
- **Updates.** If a list is updated, you'll see what changed on **Discover** and can choose whether to accept it. Cards you made or edited never change.
- **Removing a list** keeps the cards you already have.

**Accuracy.** AI models wrote the meanings and chose the levels. No teacher has reviewed them, and the levels aren't official.

- An AI also read through all 4,700 entries for this app. Of the 1,412 words that also appear on a British school list, 99% had a matching meaning. Nine in ten words are within one level of the Instituto Cervantes syllabus.
- If you spot a mistake, edit the card. Some everyday words are missing, such as *diccionario* and *bocadillo*.
- Words are ordered by how common they are in film subtitles, so the higher levels have a lot of crime and war, and a few vulgar or sexual words.
- To include Latin American words like *el jugo* and *el celular*, turn on **Show Latin American words** in **Settings → Latin America**.

#### Add a list from a link

You can also add your own list, or one somebody shared, from a link to a Google Sheet or a CSV file. It needs a column named **Spanish** and, if possible, one named **English**.

- **Google Sheets.** Share the sheet with **Anyone with the link**, then copy its link into the app.
- **GitHub.** Open the file, press **Raw** and copy the address of that page.

Press **Preview** to see the words before you add them.

- **Permission.** The app asks before it contacts a new site, because the site will see your IP address. If you remove a site from **Allowed sites**, you'll keep its lists, but they won't be checked for updates.
- **Order.** The words arrive in the order of the file.
- **Missing translations** come from the dictionary, and are marked for you to check. If a list from A1 to B2 has the word, you'll get its translation instead.
- **Notes and tags** in the file aren't used. Each card is tagged with the name of its list.
- **Limits.** The link must start with `https://`, and the file can have up to 50,000 lines or 10 MB.

## Try changes safely

To try things without affecting your cards, run `npm run sandbox`. This opens a second copy of the app at <http://localhost:4758>.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time) |
| `npm run sandbox -- --reset` | An empty deck, as a new user sees the app |
| `npm run sandbox -- --copy` | A fresh copy of your real deck |
| `npm run sandbox -- --no-ai` | The AI switched off for this run; combine it with the others |

The sandbox uses your real API keys, so AI requests cost money unless you add `--no-ai`.

To run the tests, use `npm test`. You'll need to have started the app once, so the dictionary is there.

To check how the pages look, use `npm run check-pages`. It opens every page in light and dark, on a wide and a narrow window, and tells you which ones have an error, don't fit, or would be hard to use with a screen reader. It takes less than a minute and needs Chrome.

## Troubleshooting

- **A message says Spanishmaxxing isn't running.** The app was stopped while its page stayed open, for example because the Terminal window was closed. Open it again as in [Run the app](#run-the-app), then reload the page.
- **No translations, origins or suggestions.** The dictionary is missing. Stop the app, run `bash install.sh` in its folder and start it again.
- **macOS won't open `start.command`.** See [Run the app](#run-the-app).
- **`node: command not found`.** Open the app with `start.command` instead.
- **An error mentions `node:sqlite`.** Your Node.js is too old. Install version 24 or newer, or run `bash install.sh` and use `start.command`.
- **The app says it can't open your deck.** See [If the app can't open your deck](#if-the-app-cant-open-your-deck).
- **Port 4757 is already in use.** The app is probably already open at <http://localhost:4757>. If not, use another port: `PORT=4800 npm start`.
- **No sound, or you don't like the voice.** On a Mac, download the voice Mónica (ideally "Enhanced") in System Settings → Accessibility → Spoken Content. On other computers, the app uses your browser's Spanish voice, if it has one.

## Your data

Your cards and progress are saved on your computer, in `data/user.db`.

- **To back up,** press **Download a backup** in **Settings → Backup**. Don't copy `data/user.db` yourself, as it may be missing your latest changes.
- **To restore a backup** or move to another computer, press **Upload a backup**. This replaces your current deck, but the last five decks you replaced are kept in case you change your mind.
- **To go back to a deck you replaced,** choose it under **Previous decks** in **Settings → Backup**.
- **To go back to your deck from before an update,** press **Upload a backup** and choose a file from `data/before-upgrade`. The app saves a copy there when an update changes how your deck is stored, and keeps the last five. The highest number in the name is the newest.

Backups don't include your API keys or colours.

See [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) for a guided tour of the code.

### If the app can't open your deck

The reason is in the window you started the app from.

- **Your deck was last used with a newer version of the app.** [Update the app](#install) and open it again.
- **Your deck is being used by another program.** Close that program, for example one you opened the deck file with, and open the app again.
- **Your deck couldn't be upgraded.** Your deck hasn't changed. Make sure your disk isn't full and open the app again. If that doesn't help, [report it](#feedback) with the text from that window.
- **Your deck can't be read.** Start again from a copy:
  1. Close the app.
  2. Move `user.db` from the `data` folder to another place, along with `user.db-wal` and `user.db-shm` if they're there. Don't delete them.
  3. Open the app. Your deck will be empty.
  4. In **Settings → Backup**, go back to one of your **Previous decks**, or press **Upload a backup** and choose the newest copy you have: a backup you downloaded, or a file from `data/before-upgrade`.

## Feedback

Found a problem or have an idea?

- [Open an issue](https://github.com/alv31415/Spanishmaxxing/issues/new/choose) on GitHub. Issues are public.
- No GitHub account? Use [this form](https://forms.gle/xEZEFmLiTAadQX6r9). Only the author sees your answers.

The app doesn't collect any data about you. If you've added a word list, it checks for updates when it opens, on GitHub or on the site your link leads to.

## Build your own

Feel free to fork this project and make it your own, for another language, another subject, or just the way you like it.

- [How it works](docs/HOW_IT_WORKS.md) explains the code, and where to change what.
- It's plain JavaScript, with no framework or build step.
- This project started as a copy of [Mandarinmaxxing](https://github.com/alv31415/Mandarinmaxxing). With both folders side by side, `npm run compare` shows where the two differ in the files they share.
- Use `npm run sandbox` to try your changes, and `npm test` and `npm run check-pages` to check them.
- In your fork, change `REPO` in [public/shared/feedback.js](public/shared/feedback.js) so feedback goes to you.

The [licence](LICENSE) allows all of this, as long as you keep the copyright notice and licence text.

## Licence

This project is released under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE): MIT-style permissions for everyone except Anthropic, PBC and its affiliates. It is source-available, not an OSI-approved open source licence.

The reference data is downloaded by `npm run setup`, is not part of this repository, and keeps its own licences:

- [Wiktionary](https://en.wiktionary.org) (CC BY-SA 4.0), as extracted by [kaikki.org](https://kaikki.org/dictionary/Spanish/): meanings, origins, conjugations, examples
- [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (CC BY-SA 4.0): how common each word is, from film subtitles ([OpenSubtitles](https://www.opensubtitles.org) 2018, through [OPUS](https://opus.nlpl.eu))

The word lists are downloaded only when you add one, and are not part of this repository either:

- [SpanishForge phrases-data](https://github.com/SpanishForge/phrases-data) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)): the words, levels and meanings of the lists on **Discover**, written with AI. Their order comes from FrequencyWords (CC BY-SA 4.0, above). Changes made here:
  - nouns get their article, and questions their question marks
  - a verb and its *-se* form share one card
  - twelve spellings that are two words (*el cura*, *la cura*) become two cards each, with meanings written for this app
  - one misspelt meaning is corrected
  - words more usual in Latin America are marked, and left out unless you ask for them

  If you pass on cards made from these lists, the same licence applies to them: name SpanishForge, say what was changed, and share under CC BY-SA 4.0.
