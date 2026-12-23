// Turns a Document AI Extract result into clause rows that each carry a page
// anchor taken from Sarvam's own annotations. A clause whose annotation has no
// page number is dropped: no finding may exist without a page it can land on.

import { priceClauses, formatINR } from './money.mjs';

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

function minConfidence(annotation) {
  const values = [];
  for (const key of ['verbatim_text', 'title', 'type', 'clause_number']) {
    const c = annotation?.[key]?.confidence;
    if (typeof c === 'number') values.push(c);
  }
  return values.length ? Math.min(...values) : null;
}

export function normalizeResult(raw, { sumInsuredInr, sumInsuredSource, assumptions } = {}) {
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

  const priced = priceClauses(kept, { sumInsuredInr: sumInsured, assumptions });

  return {
    document: {
      type: result.document_type || 'other',
      insurer_or_lender: result.insurer_or_lender || null,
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
    top_ids: priced.top_ids,
  };
}
