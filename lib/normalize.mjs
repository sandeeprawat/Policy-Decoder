// Turns a Document AI Extract result into clause rows that each carry a page
// anchor taken from Sarvam's own annotations. A clause whose annotation has no
// page number is dropped: no finding may exist without a page it can land on.

import { priceClauses, formatINR } from './money.mjs';
import { classify, redFlags, DOC_LABELS, TAXONOMY } from './taxonomy.mjs';
import { scenarioSummary, adviceFor } from './scenarios.mjs';

const FIELD_PRIORITY = ['verbatim_text', 'title', 'type', 'clause_number'];

function anchorFor(annotation) {
  if (!annotation || typeof annotation !== 'object') return null;
  for (const field of FIELD_PRIORITY) {
    const node = annotation[field];
    const sources = Array.isArray(node?.sources) ? node.sources : [];
    const src = sources.find((s) => Number.isFinite(s?.page_num));
    if (src) {
      const bbox = Array.isArray(src.bbox_norm) && src.bbox_norm.length === 4 ? src.bbox_norm : null;
      const region = Array.isArray(src.region_norm) && src.region_norm.length === 4 ? src.region_norm : null;
      return {
        page: src.page_num,
        bbox,
        region,
        anchor_field: field,
        confidence: typeof node?.confidence === 'number' ? node.confidence : null,
      };
    }
  }
  return null;
}

const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function minConfidence(annotation) {
  const values = [];
  for (const key of ['verbatim_text', 'title', 'type', 'clause_number']) {
    const c = annotation?.[key]?.confidence;
    if (typeof c === 'number') values.push(c);
  }
  return values.length ? Math.min(...values) : null;
}

export function normalizeResult(raw, { sumInsuredInr, sumInsuredSource, assumptions, docTypeOverride } = {}) {
  const result = raw?.result || {};
  const annotations = raw?.annotations || {};
  const docSum = typeof result.sum_insured_inr === 'number' ? result.sum_insured_inr : null;
  const sumInsured = docSum ?? sumInsuredInr ?? 500000;
  const sumSource = docSum ? 'document' : sumInsuredInr ? 'supplied' : 'assumed';

  const rows = Array.isArray(result.clauses) ? result.clauses : [];
  const kept = [];
  let dropped = 0;
  rows.forEach((c, i) => {
    const annotation = annotations?.clauses?.[i];
    const anchor = anchorFor(annotation);
    const text = (c?.verbatim_text || '').trim();
    if (!anchor || !text) {
      dropped += 1;
      return;
    }
    kept.push({
      id: `c${i + 1}`,
      number: c.clause_number || '',
      title: (c.title || '').trim() || 'Clause',
      type: c.type || 'other',
      text,
      percent: typeof c.percent === 'number' ? c.percent : null,
      amount_inr: typeof c.amount_inr === 'number' ? c.amount_inr : null,
      duration_months: typeof c.duration_months === 'number' ? c.duration_months : null,
      duration_days: typeof c.duration_days === 'number' ? c.duration_days : null,
      applies_to: c.applies_to || '',
      page: anchor.page,
      bbox: anchor.bbox,
      region: anchor.region,
      confidence: minConfidence(annotation) ?? anchor.confidence,
    });
  });

  const ctx = {
    sumInsuredInr: sumInsured,
    monthlyRentInr: numOrNull(result.monthly_rent_inr),
    monthlySalaryInr: numOrNull(result.monthly_salary_inr),
    principalInr: numOrNull(result.principal_inr),
    tenureMonths: numOrNull(result.tenure_months),
    assumptions,
  };
  const priced = priceClauses(kept, ctx);

  // The extractor names the document type; a keyword classifier cross-checks it
  // and takes over when the extractor gives up with "other".
  const texts = kept.map((c) => `${c.title} ${c.text}`.slice(0, 300));
  const guessed = classify(texts, result.document_type, docTypeOverride);
  const docType = guessed.type;
  const flags = redFlags(docType, priced.clauses);

  const analysis = {
    document: {
      type: docType,
      type_source: guessed.source,
      type_label: (DOC_LABELS[docType] || DOC_LABELS.other).name,
      exposure_label: (DOC_LABELS[docType] || DOC_LABELS.other).exposureLabel,
      payer_label: (DOC_LABELS[docType] || DOC_LABELS.other).payer,
      at_stake_label: (DOC_LABELS[docType] || DOC_LABELS.other).atStake,
      insurer_or_lender: result.insurer_or_lender || null,
      monthly_rent_inr: ctx.monthlyRentInr,
      principal_inr: ctx.principalInr,
      tenure_months: ctx.tenureMonths,
      product_name: result.product_name || null,
      sum_insured_inr: sumInsured,
      sum_insured_source: sumSource,
      sum_insured_display: formatINR(sumInsured),
    },
    pages_processed: raw?.usage?.pages_processed ?? null,
    clauses_total: rows.length,
    clauses_kept: priced.clauses.length,
    clauses_dropped_no_anchor: dropped,
    clauses: priced.clauses,
    total_every_claim_inr: priced.total_every_claim_inr,
    total_income_at_risk_inr: priced.total_income_at_risk_inr,
    top_ids: priced.top_ids,
    red_flags: flags.flags,
    red_flag_score: flags.score,
    checks_run: flags.checks,
    taxonomy: (TAXONOMY[docType] || []).map(([t]) => t),
    context: {
      monthly_rent_inr: ctx.monthlyRentInr,
      monthly_salary_inr: ctx.monthlySalaryInr,
      principal_inr: ctx.principalInr,
      tenure_months: ctx.tenureMonths,
    },
  };

  // The two situations the product is about get their own arithmetic and their
  // own side of the table: tenant and borrower.
  analysis.scenario = scenarioSummary(analysis);
  if (analysis.scenario) {
    for (const clause of analysis.clauses) {
      if (!clause.what_to_do) clause.what_to_do = adviceFor(analysis.document.type, clause.type);
    }
  }
  return analysis;
}
