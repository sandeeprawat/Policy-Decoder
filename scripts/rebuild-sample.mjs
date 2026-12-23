// Rebuilds public/sample/sample.json from stored Sarvam responses, so wording
// fixes can be checked without paying for Document AI or speech again.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const { normalizeResult } = await import('../lib/normalize.mjs');
const { keepKnownClauses, fillMissingFindings, allowedNumbers } = await import('../lib/verdict.mjs');

const raw = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/raw/last_results.json'), 'utf8'));
const findingsRaw = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/raw/last_findings.json'), 'utf8'));
const scriptRaw = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/raw/last_script.json'), 'utf8'));
const previous = JSON.parse(fs.readFileSync(path.join(root, 'public/sample/sample.json'), 'utf8'));

const analysis = normalizeResult(raw, { sumInsuredInr: 500000 });
const allowed = allowedNumbers(analysis);
const modelFindings = keepKnownClauses(findingsRaw.findings, analysis, allowed);
const findings = fillMissingFindings(modelFindings, analysis.clauses.slice(0, 8), allowed);

const sample = {
  generated_at: previous.generated_at,
  source: previous.source,
  analysis,
  findings,
  verdict_hi: scriptRaw.verdict_hi,
  verdict_source: 'model',
  contradictions: [],
  audio: 'verdict.mp3',
};
fs.writeFileSync(path.join(root, 'public/sample/sample.json'), JSON.stringify(sample, null, 1));
console.log('total', analysis.total_every_claim_inr, 'clauses', analysis.clauses_kept, 'cards', findings.length);
for (const f of findings) {
  const c = analysis.clauses.find((x) => x.id === f.clause_id);
  console.log(` ${f.clause_id} p${c.page} ${String(c.exposure_inr).padStart(7)} ${f.derived ? '[code] ' : ''}${f.why_it_costs.slice(0, 90)}`);
}
