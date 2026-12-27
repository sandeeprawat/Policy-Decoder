// Builds the free rental sample in every language the app offers: the verdict
// text and the spoken audio, stored beside the sample so a reviewer can switch
// the language and hear it without spending a live run.
//
//   node scripts/build-sample-languages.mjs bn-IN ml-IN
//
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const env = fs.readFileSync(path.join(root, '.env'), 'utf8');
for (const line of env.split('\n')) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m) process.env[m[1]] = m[2].trim();
}

const { chatJSON, speak, translateText } = await import('../lib/sarvam.mjs');
const { SCRIPT_SCHEMA } = await import('../lib/schema.mjs');
const { scriptMessages, allowedNumbers, inventedNumbers } = await import('../lib/verdict.mjs');
const { languageFor, wrongScript } = await import('../lib/languages.mjs');

const samplePath = path.join(root, 'public/sample/rental.json');
const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
const analysis = sample.analysis;
const allowed = allowedNumbers(analysis);

const codes = process.argv.slice(2);
if (!codes.length) throw new Error('pass language codes');

sample.verdicts = sample.verdicts || {};

const letterCount = (t) => (String(t).match(/[\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0A80-\u0AFF\u0B00-\u0B7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F A-Za-z]/g) || []).length;

for (const code of codes) {
 try {
  const L = languageFor(code);
  let text = '';
  let from = 'model';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const sc = await chatJSON({ messages: scriptMessages(analysis, code), schema: SCRIPT_SCHEMA, name: 'policy_script', maxTokens: 1600, temperature: 0.35 + attempt * 0.1 });
    text = String(sc.data?.verdict_hi || '').replace(/\s+/g, ' ').trim();
    if (text && letterCount(text) >= 60 && !wrongScript(text, code)) break;
    text = '';
  }
  if (!text || letterCount(text) < 60 || wrongScript(text, code) || inventedNumbers(text, allowed).length) {
    const en = await chatJSON({ messages: scriptMessages(analysis, 'en-IN'), schema: SCRIPT_SCHEMA, name: 'policy_script', maxTokens: 1600, temperature: 0.35 });
    const draft = String(en.data?.verdict_hi || '').replace(/\s+/g, ' ').trim();
    text = await translateText({ text: draft, target: code, source: /[A-Za-z]/.test(draft) ? 'en-IN' : 'auto' });
    from = 'translated';
  }
  if (wrongScript(text, code) || inventedNumbers(text, allowed).length || letterCount(text) < 60) {
    console.log('SKIP', code, 'still drifting, inventing or degenerate');
    continue;
  }
  const audio = await speak({ text, language: code, speaker: L.speaker });
  const file = code === 'hi-IN' ? 'rental.mp3' : `rental-${code.toLowerCase()}.mp3`;
  fs.writeFileSync(path.join(root, 'public/sample', file), audio);
  sample.verdicts[code] = { text, audio: `/sample/${file}`, source: from };
  console.log('OK', code, from, text.length, 'chars', Math.round(audio.length / 1024), 'KB ->', file);
 } catch (err) {
  console.log('FAIL', code, String(err.message || err).slice(0, 120));
 }
}

fs.writeFileSync(samplePath, JSON.stringify(sample, null, 1));
console.log('wrote', samplePath, Object.keys(sample.verdicts).length, 'languages');
