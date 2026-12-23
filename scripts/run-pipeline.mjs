// Runs the whole pipeline outside Netlify. Used to build the worked sample that
// ships with the site, and to re-check the code against a stored Extract result
// without paying Document AI again.
//
//   node scripts/run-pipeline.mjs --pdf ../samples/arogya_specimen_excerpt.pdf --sum 500000
//   node scripts/run-pipeline.mjs --from-raw fixtures/raw/test_p6_results.json --sum 500000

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
const { EXTRACT_SCHEMA, FINDINGS_SCHEMA, SCRIPT_SCHEMA, CONTRADICTION_SCHEMA } = await import('../lib/schema.mjs');
const { normalizeResult } = await import('../lib/normalize.mjs');
const {
  findingsMessages,
  scriptMessages,
  contradictionMessages,
  allowedNumbers,
  inventedNumbers,
  keepKnownClauses,
  fillMissingFindings,
  keepKnownContradictions,
  fallbackVerdictHindi,
} = await import('../lib/verdict.mjs');

const args = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const fromRaw = arg('from-raw');
const pdfPath = arg('pdf');
const sum = Number(arg('sum', '500000'));
const outDir = path.resolve(root, arg('out', 'public/sample'));
const t0 = Date.now();
const step = (msg) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);

let raw;
if (fromRaw) {
  raw = JSON.parse(fs.readFileSync(path.resolve(root, fromRaw), 'utf8'));
  step(`reused Extract result from ${fromRaw}`);
} else {
  if (!pdfPath) throw new Error('pass --pdf or --from-raw');
  const bytes = new Uint8Array(fs.readFileSync(path.resolve(root, pdfPath)));
  const job = await startExtractJob({
    bytes,
    filename: path.basename(pdfPath),
    mime: 'application/pdf',
    schema: EXTRACT_SCHEMA,
    language: 'en-IN',
    mode: 'basic',
  });
  step(`extract job ${job.job_id} started`);
  let status = 'pending';
  for (let i = 0; i < 120; i += 1) {
    await new Promise((r) => setTimeout(r, 2500));
    const s = await getJobStatus(job.job_id);
    status = s.status;
    if (['completed', 'partially_completed', 'failed', 'rejected'].includes(status)) break;
  }
  step(`extract ${status}`);
  raw = await getJobResults(job.job_id);
  fs.writeFileSync(path.join(root, 'fixtures/raw/last_results.json'), JSON.stringify(raw, null, 1));
}

const analysis = normalizeResult(raw, { sumInsuredInr: sum });
step(
  `normalised: ${analysis.clauses_kept}/${analysis.clauses_total} clauses anchored, ` +
    `${analysis.clauses_dropped_no_anchor} dropped for no anchor, pages ${analysis.pages_processed}`
);
for (const c of analysis.clauses) {
  console.log(
    `  ${c.id} p${c.page} ${c.type.padEnd(18)} ${String(c.exposure_inr).padStart(7)}  ${c.title.slice(0, 60)}`
  );
}

const allowed = allowedNumbers(analysis);
const f = await chatJSON({ messages: findingsMessages(analysis), schema: FINDINGS_SCHEMA, name: 'policy_findings' });
fs.writeFileSync(path.join(root, 'fixtures/raw/last_findings.json'), JSON.stringify(f.data, null, 1));
const modelFindings = keepKnownClauses(f.data?.findings, analysis, allowed);
const findings = fillMissingFindings(modelFindings, analysis.clauses.slice(0, 8), allowed);
step(`findings: ${modelFindings.length} from the model, ${findings.length} cards (${f.usage?.prompt_tokens}p/${f.usage?.completion_tokens}c)`);

const sc = await chatJSON({ messages: scriptMessages(analysis), schema: SCRIPT_SCHEMA, name: 'policy_script', maxTokens: 900, temperature: 0.4 });
fs.writeFileSync(path.join(root, 'fixtures/raw/last_script.json'), JSON.stringify(sc.data, null, 1));
let verdictHi = String(sc.data?.verdict_hi || '').replace(/\b(\w+)\s+\1\b/gi, '$1').replace(/\s+/g, ' ').trim();
const bad = inventedNumbers(verdictHi, allowed);
step(`script: ${verdictHi.length} chars (${sc.usage?.completion_tokens}c), invented numbers: ${bad.length ? bad.join(',') : 'none'}`);
if (bad.length || verdictHi.length < 60) {
  verdictHi = fallbackVerdictHindi(analysis);
  step('used the code-composed Hindi fallback');
}

const c = await chatJSON({
  messages: contradictionMessages(analysis),
  schema: CONTRADICTION_SCHEMA,
  name: 'policy_contradictions',
  maxTokens: 1200,
  temperature: 0.1,
});
const contradictions = keepKnownContradictions(c.data?.contradictions, analysis).map((x) => {
  const a = analysis.clauses.find((y) => y.id === x.clause_a_id);
  const b = analysis.clauses.find((y) => y.id === x.clause_b_id);
  return { ...x, page_a: a?.page ?? null, page_b: b?.page ?? null };
});
step(`contradictions: ${contradictions.length}`);

const audio = await speak({ text: verdictHi });
step(`speech: ${(audio.length / 1024).toFixed(0)} KB for ${verdictHi.length} chars`);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'verdict.mp3'), audio);
const sample = {
  generated_at: new Date().toISOString(),
  source: {
    title: 'Arogya Sanjeevani, Niva Bupa Health Insurance Co. Ltd. (IRDAI standard wording)',
    publisher: 'Insurance Regulatory and Development Authority of India',
    url: 'https://irdai.gov.in/documents/37343/931203/NBHHLIP22151V012122_HEALTH2134.pdf/ddc465e4-2012-c8bf-c582-7463e0c75c74?download=true',
    pages_used: 'pages 1, 2, 3, 5, 6, 11, 12 and 15 of the 26-page document',
    file: 'specimen.pdf',
  },
  analysis,
  findings,
  verdict_hi: verdictHi,
  verdict_source: bad.length ? 'fallback' : 'model',
  contradictions,
  audio: 'verdict.mp3',
};
fs.writeFileSync(path.join(outDir, 'sample.json'), JSON.stringify(sample, null, 1));
step(`wrote ${path.join(outDir, 'sample.json')}`);
console.log('\nVERDICT_HI:\n' + verdictHi + '\n');
for (const f of findings) {
  const cl = analysis.clauses.find((x) => x.id === f.clause_id);
  console.log(`- ${f.clause_id} (p${cl?.page}) ${f.why_it_costs}\n    do: ${f.what_to_do}`);
}
for (const x of contradictions) console.log(`! ${x.clause_a_id} vs ${x.clause_b_id}: ${x.issue}`);
