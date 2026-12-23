// Sound: which of the Mac's voices is chosen, and what is refused.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { pickVoice, speech } from '../lib/speech.js';

const LIST = `Albert              en_US    # Hello! My name is Albert.
Eddy (Spanish (Spain)) es_ES    # ¡Hola! Me llamo Eddy.
Mónica (Spanish (Spain)) es_ES    # ¡Hola! Me llamo Mónica.
Paulina             es_MX    # ¡Hola! Me llamo Paulina.`;

test('the voice always belongs to the chosen Spanish, and a better version is preferred', () => {
  assert.equal(pickVoice(LIST, 'es-ES'), 'Mónica (Spanish (Spain))');
  assert.equal(pickVoice(LIST.normalize('NFD'), 'es-ES'), 'Mónica (Spanish (Spain))');
  assert.equal(pickVoice(LIST, 'es-MX'), 'Paulina');
  assert.equal(pickVoice(LIST + '\nJorge (Enhanced)    es_ES    # ¡Hola! Me llamo Jorge.', 'es-ES'), 'Jorge (Enhanced)');
  assert.equal(pickVoice('Albert              en_US    # Hello!', 'es-ES'), null, 'never a voice of another language');
  assert.equal(pickVoice(LIST, 'constructor'), null);
});

test('text is read aloud as a WAV file, whatever characters it holds', async (t) => {
  await assert.rejects(speech('¿?', { accent: 'es-ES' }), { status: 400 });
  await assert.rejects(speech('a'.repeat(501), { accent: 'es-ES' }), { status: 400 });
  await assert.rejects(speech('hola', { accent: 'xx' }), { status: 404 });
  let sound;
  try { sound = await speech('-o hombre; "hambre" $(ls) [[rate 1]]', { accent: 'es-ES' }); } catch (e) {
    if (e.status === 404) return t.skip('no Spanish voice on this computer');
    throw e;
  }
  assert.equal(sound.subarray(0, 4).toString(), 'RIFF');
  assert.ok(sound.length > 20_000, 'it holds some sound');
});
