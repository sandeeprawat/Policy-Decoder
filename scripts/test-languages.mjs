// Runs one stored analysis through all three language legs for each language,
// on the live Sarvam key: the verdict script, the spoken summary, and a spoken
// follow-up. Prints a pass or fail per leg so a language is only offered when
// it actually holds in its own script.
//
//   node scripts/test-languages.mjs bn-IN ml-IN od-IN pa-IN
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

const { chatJSON, speak, transcribe } = await import('../lib/sarvam.mjs');
const { SCRIPT_SCHEMA, FINDINGS_SCHEMA } = await import('../lib/schema.mjs');
const { scriptMessages, findingsMessages, askMessages, allowedNumbers, inventedNumbers, keepKnownClauses } =
  await import('../lib/verdict.mjs');
const { languageFor, wrongScript, scriptFit } = await import('../lib/languages.mjs');

const sample = JSON.parse(fs.readFileSync(path.join(root, 'public/sample/rental.json'), 'utf8'));
const analysis = sample.analysis;

const wanted = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['hi-IN', 'bn-IN', 'ml-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN', 'mr-IN', 'kn-IN', 'gu-IN', 'en-IN'];

const question = 'Can the landlord keep my deposit?';
const out = [];

for (const code of wanted) {
  const L = languageFor(code);
  const row = { code, english: L.english, script: L.script };
  try {
    const sc = await chatJSON({ messages: scriptMessages(analysis, code), schema: SCRIPT_SCHEMA, name: 'policy_script', maxTokens: 900, temperature: 0.4 });
    const text = String(sc.data?.verdict_hi || '').replace(/\s+/g, ' ').trim();
    row.chars = text.length;
    row.drift = wrongScript(text, code);
    row.fit = Number(scriptFit(text, code).fit.toFixed(2));
    row.invented = inventedNumbers(text, allowedNumbers(analysis)).length;
    row.verdict_ok = !row.drift && row.invented === 0 && text.length >= 60;
    row.verdict_sample = text.slice(0, 90);

    const audio = await speak({ text, language: code, speaker: L.speaker });
    row.audio_kb = Math.round(audio.length / 1024);
    fs.writeFileSync(path.join('/tmp', `lang-${code}.mp3`), audio);

    // Saaras refuses clips over 30s, so the speech check listens to the first
    // 25 seconds: enough to hear the opening line in the right language.
    const { execFileSync } = await import('node:child_process');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join('/tmp', `lang-${code}.mp3`), '-t', '25', path.join('/tmp', `lang-${code}-clip.mp3`)]);
    const clip = fs.readFileSync(path.join('/tmp', `lang-${code}-clip.mp3`));
    const stt = await transcribe({ bytes: new Uint8Array(clip), mime: 'audio/mpeg', filename: `${code}-clip.mp3`, language: code });
    row.heard_chars = stt.transcript.length;
    row.heard_fit = Number(scriptFit(stt.transcript, code).fit.toFixed(2));
    row.heard_sample = stt.transcript.slice(0, 70);
    row.speech_ok = row.audio_kb > 20 && row.heard_fit >= 0.5;

    const ask = await chatJSON({ messages: askMessages(analysis, question, code), schema: FINDINGS_SCHEMA, name: 'answer', maxTokens: 700, temperature: 0.3 });
    const answer = JSON.stringify(ask.data || {});
    row.answer_drift = wrongScript(answer, code);
    row.answer_ok = !row.answer_drift;

    row.pass = row.verdict_ok && row.speech_ok && row.answer_ok;
  } catch (err) {
    row.error = String(err.message || err).slice(0, 160);
    row.pass = false;
  }
  out.push(row);
  console.log(JSON.stringify(row));
}

fs.writeFileSync('/tmp/lang-report.json', JSON.stringify(out, null, 1));
console.log('\nSUMMARY');
for (const r of out) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.code} ${r.english} verdict=${r.verdict_ok} speech=${r.speech_ok} answer=${r.answer_ok}${r.error ? ' err=' + r.error : ''}`);
