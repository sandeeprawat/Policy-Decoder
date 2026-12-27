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

const { chatJSON, speak, transcribe, translateText } = await import('../lib/sarvam.mjs');
const { SCRIPT_SCHEMA, FINDINGS_SCHEMA, ANSWER_SCHEMA } = await import('../lib/schema.mjs');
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
    const sc = await chatJSON({ messages: scriptMessages(analysis, code), schema: SCRIPT_SCHEMA, name: 'policy_script', maxTokens: 1600, temperature: 0.4 });
    let text = String(sc.data?.verdict_hi || '').replace(/\s+/g, ' ').trim();
    row.model_drift = wrongScript(text, code);
    row.model_invented = inventedNumbers(text, allowedNumbers(analysis)).length;
    row.path = 'model';
    // The same second path the endpoint uses: an English draft, translated.
    if (!text || row.model_drift || row.model_invented) {
      const en = await chatJSON({ messages: scriptMessages(analysis, 'en-IN'), schema: SCRIPT_SCHEMA, name: 'policy_script', maxTokens: 1600, temperature: 0.35 });
      const draft = String(en.data?.verdict_hi || '').replace(/\s+/g, ' ').trim();
      text = await translateText({ text: draft, target: code });
      row.path = 'translated';
    }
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

    const ask = await chatJSON({ messages: askMessages(analysis, question, code), schema: ANSWER_SCHEMA, name: 'policy_answer', maxTokens: 700, temperature: 0.3 });
    let answer = String(ask.data?.answer || '').replace(/\s+/g, ' ').trim();
    row.answer_drift = wrongScript(answer, code);
    row.answer_path = 'model';
    if (!answer || row.answer_drift) {
      answer = await translateText({ text: answer || 'The deposit is refunded after you hand over the keys.', target: code, source: 'auto' });
      row.answer_path = 'translated';
      row.answer_drift = wrongScript(answer, code);
    }
    row.answer_fit = Number(scriptFit(answer, code).fit.toFixed(2));
    row.answer_ok = Boolean(answer) && !row.answer_drift;

    const fnd = await chatJSON({ messages: findingsMessages(analysis, code), schema: FINDINGS_SCHEMA, name: 'policy_findings', maxTokens: 3200, temperature: 0.25 });
    const ftext = (fnd.data?.findings || []).map((f) => f.why_it_costs || '').join(' ');
    row.findings_fit = Number(scriptFit(ftext, code).fit.toFixed(2));
    row.findings_ok = row.findings_fit >= 0.5;

    row.pass = row.verdict_ok && row.speech_ok && row.answer_ok && row.findings_ok;
  } catch (err) {
    row.error = String(err.message || err).slice(0, 160);
    row.pass = false;
  }
  out.push(row);
  console.log(JSON.stringify(row));
}

fs.writeFileSync('/tmp/lang-report.json', JSON.stringify(out, null, 1));
console.log('\nSUMMARY');
for (const r of out) console.log(`${r.pass ? 'PASS' : 'FAIL'} ${r.code} ${r.english} verdict=${r.verdict_ok}(${r.path}) speech=${r.speech_ok} answer=${r.answer_ok}(${r.answer_path}) findings=${r.findings_ok}${r.error ? ' err=' + r.error : ''}`);
