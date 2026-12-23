// Offline check of the widened document types. Builds synthetic Document AI
// results (same shape as the real ones, with annotations carrying page numbers)
// and runs them through normalisation, pricing and the red-flag rules. No API
// call, no credit spent.
//
//   node scripts/test-taxonomy.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { normalizeResult } = await import('../lib/normalize.mjs');
const { fallbackVerdictHindi, allowedNumbers, inventedNumbers } = await import('../lib/verdict.mjs');

function ann(clauses) {
  const out = { clauses: [] };
  clauses.forEach((c, i) => {
    const page = c._page || 1;
    out.clauses.push({
      title: { confidence: 0.93, sources: [{ page_num: page, bbox_norm: [0.1, 0.1 + i * 0.02, 0.9, 0.12 + i * 0.02] }] },
      verbatim_text: { confidence: 0.91, sources: [{ page_num: page, bbox_norm: [0.1, 0.1 + i * 0.02, 0.9, 0.12 + i * 0.02] }] },
      type: { confidence: 0.88, sources: [{ page_num: page }] },
    });
  });
  return out;
}

function build(result) {
  const clauses = result.clauses.map((c) => {
    const { _page, ...rest } = c;
    return rest;
  });
  return { result: { ...result, clauses }, annotations: ann(result.clauses), usage: { pages_processed: 6 } };
}

const fixtures = {
  rental: build({
    document_type: 'rental_agreement',
    insurer_or_lender: 'Landlord: R. Mehta',
    product_name: 'Leave and licence, Sector 62 Noida',
    monthly_rent_inr: 35000,
    tenure_months: 22,
    clauses: [
      { _page: 1, clause_number: '3', title: 'Security deposit', type: 'security_deposit', verbatim_text: 'The Licensee shall pay an interest free security deposit of three months rent, refundable within 60 days of vacating.', duration_months: 3 },
      { _page: 2, clause_number: '7', title: 'Notice period', type: 'notice_period', verbatim_text: 'Either party may terminate by giving three months written notice.', duration_months: 3 },
      { _page: 2, clause_number: '8', title: 'Lock-in', type: 'lock_in', verbatim_text: 'A lock-in period of eleven months applies.', duration_months: 11 },
      { _page: 3, clause_number: '5', title: 'Rent escalation', type: 'rent_escalation', verbatim_text: 'Rent shall increase by 15 percent on each anniversary.', percent: 15 },
      { _page: 3, clause_number: '6', title: 'Maintenance', type: 'maintenance_charge', verbatim_text: 'The Licensee shall pay all maintenance charges as demanded by the society.' },
      { _page: 4, clause_number: '12', title: 'Entry', type: 'entry_rights', verbatim_text: 'The Licensor may enter the premises at any time for inspection.' },
      { _page: 4, clause_number: '15', title: 'Brokerage', type: 'brokerage', verbatim_text: 'Brokerage of one month rent plus GST payable by the Licensee.', amount_inr: 35000 },
    ],
  }),
  job: build({
    document_type: 'job_offer',
    insurer_or_lender: 'Acme Technologies Pvt Ltd',
    product_name: 'Senior Engineering Manager',
    monthly_salary_inr: 400000,
    tenure_months: 12,
    clauses: [
      { _page: 1, clause_number: '4', title: 'Training bond', type: 'bond_or_training_cost', verbatim_text: 'You agree to reimburse a training bond of Rs 4,00,000 if you resign within 24 months.', amount_inr: 400000, duration_months: 24 },
      { _page: 2, clause_number: '9', title: 'Non-compete', type: 'non_compete', verbatim_text: 'For twelve months after separation you shall not join a competitor.', duration_months: 12 },
      { _page: 2, clause_number: '7', title: 'Notice period', type: 'notice_period', verbatim_text: 'Either party may terminate with 90 days written notice.', duration_months: 3 },
      { _page: 1, clause_number: '3', title: 'Probation', type: 'probation', verbatim_text: 'You will be on probation for six months.', duration_months: 6 },
      { _page: 3, clause_number: '11', title: 'Variable pay', type: 'variable_pay', verbatim_text: 'Variable pay of up to 40 percent of fixed pay, at the company discretion.', percent: 40 },
      { _page: 3, clause_number: '14', title: 'IP assignment', type: 'ip_assignment', verbatim_text: 'All work product and inventions, whether or not during working hours, vest in the company.' },
    ],
  }),
  loan: build({
    document_type: 'loan',
    insurer_or_lender: 'HDFC Bank',
    product_name: 'Personal loan',
    principal_inr: 800000,
    tenure_months: 48,
    clauses: [
      { _page: 1, clause_number: '2', title: 'Processing fee', type: 'processing_fee', verbatim_text: 'Processing fee of 3 percent of the loan amount plus GST.', percent: 3 },
      { _page: 2, clause_number: '6', title: 'Prepayment', type: 'prepayment_penalty', verbatim_text: 'Prepayment charges of 4 percent on the outstanding principal.', percent: 4 },
      { _page: 2, clause_number: '7', title: 'Penal interest', type: 'penal_interest', verbatim_text: 'Penal interest of 3 percent per month on overdue amounts.', percent: 3 },
      { _page: 3, clause_number: '11', title: 'Bundled insurance', type: 'insurance_bundling', verbatim_text: 'A credit protect policy is included with the loan.' },
      { _page: 1, clause_number: '1', title: 'Interest rate', type: 'interest_rate', verbatim_text: 'Interest at 14 percent per annum on reducing balance.', percent: 14 },
    ],
  }),
};

let failures = 0;
for (const [name, raw] of Object.entries(fixtures)) {
  const a = normalizeResult(raw, {});
  console.log(`\n=== ${name} ===`);
  console.log(
    `type ${a.document.type} (${a.document.type_source}) · ${a.clauses_kept} clauses · worst case ${a.total_every_claim_inr} · red flags ${a.red_flags.length}/${a.checks_run} (score ${a.red_flag_score})`
  );
  for (const c of a.clauses) {
    console.log(`  p${c.page} ${c.type.padEnd(22)} ${String(c.exposure_inr).padStart(8)}  ${c.formula.slice(0, 96)}`);
  }
  for (const f of a.red_flags) console.log(`  FLAG p${f.page} ${f.label}`);
  const verdict = fallbackVerdictHindi(a);
  console.log(`  hindi fallback (${verdict.length} chars): ${verdict.slice(0, 140)}…`);
  const allowed = allowedNumbers(a);
  const bad = inventedNumbers(verdict, allowed);
  if (bad.length) {
    failures += 1;
    console.log(`  !! code-composed verdict used numbers outside the allowed set: ${bad.join(', ')}`);
  }
  if (!a.clauses.length) {
    failures += 1;
    console.log('  !! no clauses survived');
  }
}

// Regression: the shipped insurance sample must not change.
const sample = JSON.parse(fs.readFileSync(path.join(root, 'public/sample/sample.json'), 'utf8'));
const before = JSON.stringify(sample.analysis.clauses.map((c) => [c.id, c.exposure_inr]));
const reNormalized = normalizeResult(JSON.parse(fs.readFileSync(path.join(root, 'fixtures/raw/last_results.json'), 'utf8')), {
  sumInsuredInr: 500000,
});
const after = JSON.stringify(reNormalized.clauses.map((c) => [c.id, c.exposure_inr]));
console.log(`\ninsurance regression: ${before === after ? 'identical exposure per clause' : 'CHANGED'} · total ${reNormalized.total_every_claim_inr}`);
if (before !== after) failures += 1;

console.log(failures ? `\n${failures} problem(s)` : '\nall offline checks passed');
process.exit(failures ? 1 : 0);
