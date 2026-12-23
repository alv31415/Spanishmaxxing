// Saying Spanish with the Mac's own speech command, `say`. The page plays the sound it makes.
//
// Why not leave it to the browser? Browsers do not all offer the same voices: Safari only offers the smallest
// version of each, and others may read Spanish with a voice of another language. `say` sounds the
// same whatever the browser, and also uses the better "Enhanced" voices if you download them.
// On a computer without `say`, or without a Spanish voice, the page falls back to the browser's voice.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { httpError } from './errors.js';
import { hasWord } from '../public/shared/spanish.js';

const run = promisify(execFile); // starts the program directly, without a shell, so text is never read as a command
const NAMES = { 'es-ES': ['Mónica', 'Jorge'], 'es-MX': ['Paulina', 'Juan'] }; // the plain, clear voices, best first
const SLOW = '40'; // words a minute asked for; the voices do not really go that slowly, about two thirds of their normal speed

/**
 * The best voice for an accent in the output of `say -v ?`, or null. Lines look like
 * "Mónica (Enhanced)   es_ES    # ¡Hola! Me llamo Mónica."
 */
export function pickVoice(list, accent) {
  const voices = list.normalize('NFC').split('\n')
    .map((line) => /^(.+?)\s+([a-z]{2,3}_\w+)\s+#/.exec(line))
    .filter((m) => m && m[2].replace('_', '-') === accent)
    .map((m) => m[1]);
  for (const quality of [/\(Premium\)/, /\(Enhanced\)/, /./]) {
    for (const name of Object.hasOwn(NAMES, accent) ? NAMES[accent] : []) {
      const voice = voices.find((v) => v.startsWith(name) && quality.test(v));
      if (voice) return voice;
    }
  }
  return null;
}

/** `text` read aloud, as the bytes of a WAV file. Refuses with 404 where this computer cannot do it. */
export async function speech(text, { accent, slow = false }) {
  if (typeof text !== 'string' || !hasWord(text) || text.length > 500) throw httpError(400, 'Nothing to say, or too much.');
  const voice = process.platform === 'darwin' ? pickVoice((await run('say', ['-v', '?'])).stdout, accent) : null;
  if (!voice) throw httpError(404, 'This computer has no Spanish voice for the app to use.');
  const dir = await mkdtemp(path.join(tmpdir(), 'spanish-say-'));
  try {
    const file = path.join(dir, 'speech.wav');
    const saying = run('say', ['-v', voice, ...(slow ? ['-r', SLOW] : []), '-o', file, '--data-format=LEI16@22050', '-f', '-'], { timeout: 20_000 });
    // sent as input, not as an argument, so that text starting with "-" is not taken for an option;
    // [[…]] would be an instruction to `say` rather than something to read
    saying.child.stdin.on('error', () => {}); // `say` stopped early: the line below reports it
    saying.child.stdin.end(text.replaceAll('[[', ' ').replaceAll(']]', ' '));
    await saying;
    return await readFile(file);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
