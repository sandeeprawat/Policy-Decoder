// One real-document run, end to end, outside the site: the same stages the
// deployment runs, on a public specimen, with the cost written down.
//
//   node scripts/test-real.mjs --pdf ../testdocs/loan_specimen.pdf --lang hi-IN --question "..."
//
// Writes fixtures/real/<name>.json with everything the site would show, plus
// the two audio files, and prints what the run cost.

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

const { startExtractJob, getJobStatus, getJobResults, chatJSON, speak } = await import('../lib/sarvam.mjs');
const { EXTRACT_SCHEMA, FINDINGS_SCHEMA, SCRIPT_SCHEMA, CONTRADICTION_SCHEMA, ANSWER_SCHEMA } = await import('../lib/schema.mjs');
const { normalizeResult } = await import('../lib/normalize.mjs');
const {
  findingsMessages, scriptMessages, contradictionMessages, askMessages,
  allowedNumbers, inventedNumbers, keepKnownClauses, fillMissingFindings,
  keepKnownContradictions, fallbackVerdict,
} = await import('../lib/verdict.mjs');
const { languageFor } = await import('../lib/languages.mjs');

const args = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const pdfPath = arg('pdf');
const lang = arg('lang', 'hi-IN');
const question = arg('question', '');
const name = arg('name', path.basename(pdfPath || 'run', '.pdf'));
const docType = arg('doc');
if (!pdfPath) throw new Error('pass --pdf');

const bytes = fs.readFileSync(path.resolve(root, pdfPath));
const spend = { extract_pages: 0, chat_calls: 0, tts_chars: 0 };

const started = Date.now();

// 1. Document AI
const job = await startExtractJob({
  bytes,
  filename: path.basename(pdfPath),
  mime: 'application/pdf',
  schema: EXTRACT_SCHEMA,
  language: 'en-IN',
  mode: 'basic',
});
process.stdout.write(`extract job ${job.job_id} … `);
let status = null;
for (let i = 0; i < 120; i += 1) {
  await new Promise((r) => setTimeout(r, 2500));
  status = await getJobStatus(job.job_id);
  if (['completed', 'partially_completed', 'failed', 'rejected'].includes(status?.status)) break;
}
console.log(status?.status);
if (!['completed', 'partially_completed'].includes(status?.status)) {
  throw new Error(`Document AI ended as ${status?.status}`);
}
const raw = await getJobResults(job.job_id);
spend.extract_pages = raw?.usage?.pages_processed || 0;

// 2. Price in code
const analysis = normalizeResult(raw, { docTypeOverride: docType || null });
console.log(`clauses ${analysis.clauses.length}/${analysis.clauses_total}, type ${analysis.document.type}, total ${analysis.total_every_claim_inr}`);
if (analysis.scenario) console.log('scenario:', analysis.scenario.headline_label, analysis.scenario.headline_inr);

// 3. Findings + script
const allowed = allowedNumbers(analysis);
const findingsRaw = await chatJSON({ messages: findingsMessages(analysis, lang), schema: FINDINGS_SCHEMA, name: 'policy_findings' });
spend.chat_calls += 1;
let findings = keepKnownClauses(findingsRaw.data?.findings, analysis, allowed);
findings = fillMissingFindings(findings, analysis.clauses.slice(0, 8), allowed);

const scriptRaw = await chatJSON({ messages: scriptMessages(analysis, lang), schema: SCRIPT_SCHEMA, name: 'policy_script', maxTokens: 900, temperature: 0.4 });
spend.chat_calls += 1;
let verdict = String(scriptRaw.data?.verdict_hi || '').replace(/\s+/g, ' ').trim();
const bad = inventedNumbers(verdict, allowed);
if (bad.length) {
  console.log('script used numbers not in the document:', bad.join(', '), '-> code fallback');
  verdict = '';
}
const verdictSource = verdict ? 'model' : 'fallback';
if (!verdict) verdict = fallbackVerdict(analysis, lang);

// 4. Contradictions
let contradictions = [];
try {
  const c = await chatJSON({ messages: contradictionMessages(analysis), schema: CONTRADICTION_SCHEMA, name: 'policy_contradictions', maxTokens: 700 });
  spend.chat_calls += 1;
  contradictions = keepKnownContradictions(c.data?.contradictions, analysis);
} catch (err) {
  console.log('contradictions skipped:', err.message);
}

// 5. Speech for the verdict
const verdictAudio = await speak({ text: verdict, language: lang, speaker: languageFor(lang).speaker });
spend.tts_chars += verdict.length;

// 6. The spoken follow-up, asked as text so the test does not also pay for a recording
let ask = null;
if (question) {
  try {
    const a = await chatJSON({ messages: askMessages(analysis, question, lang), schema: ANSWER_SCHEMA, name: 'policy_answer', maxTokens: 700, temperature: 0.2 });
    spend.chat_calls += 1;
    const text = String(a.data?.answer || '').replace(/\s+/g, ' ').trim();
    const ids = (a.data?.clause_ids || []).filter((id) => analysis.clauses.some((c) => c.id === id));
    const invented = inventedNumbers(text, allowed);
    ask = {
      question,
      answer: text,
      clause_ids: ids,
      citations: ids.map((id) => {
        const c = analysis.clauses.find((x) => x.id === id);
        return { clause_id: id, page: c.page, title: c.title, number: c.number };
      }),
      in_document: a.data?.in_document !== false,
      invented_numbers: invented,
    };
    if (text) {
      const askAudio = await speak({ text, language: lang, speaker: languageFor(lang).speaker });
      spend.tts_chars += text.length;
      fs.mkdirSync(path.join(root, 'fixtures/real'), { recursive: true });
      fs.writeFileSync(path.join(root, `fixtures/real/${name}-ask.mp3`), askAudio);
    }
  } catch (err) {
    ask = { question, error: err.message };
  }
}

fs.mkdirSync(path.join(root, 'fixtures/real'), { recursive: true });
fs.writeFileSync(path.join(root, `fixtures/real/${name}-verdict.mp3`), verdictAudio);
const bundle = {
  name,
  source_pdf: path.basename(pdfPath),
  language: lang,
  ran_at: new Date().toISOString(),
  seconds: Math.round((Date.now() - started) / 1000),
  analysis,
  findings,
  verdict,
  verdict_source: verdictSource,
  contradictions,
  ask,
  spend,
};
fs.writeFileSync(path.join(root, `fixtures/real/${name}.json`), JSON.stringify(bundle, null, 2));

const inr = spend.extract_pages * 1 + spend.chat_calls * 0.35 + (spend.tts_chars / 1000) * 2;
console.log(`\n${name}: ${bundle.seconds}s, ${spend.extract_pages} pages, ${spend.chat_calls} chat calls, ${spend.tts_chars} spoken chars`);
console.log(`verdict (${verdictSource}):`, verdict.slice(0, 220));
if (ask) console.log('ask:', JSON.stringify(ask).slice(0, 300));
console.log(`rough cost of this run: Rs ${inr.toFixed(2)}`);
