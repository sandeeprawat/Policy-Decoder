// Every rupee figure the app shows is computed here, in code. The language
// model is never asked to do arithmetic and is never allowed to state a number
// that this module did not produce.

export const DEFAULT_ASSUMPTIONS = {
  roomRatePerDayInr: 8000,
  stayDays: 4,
  icuRatePerDayInr: 18000,
  icuDays: 2,
  associatedMultiple: 2.5, // surgeon, OT, nursing and diagnostics, as a multiple of the room rate
};

// Typical private-hospital bills used only to price a sub-limit. Each match is
// labelled in the UI as a reference cost, not as a number from the document.
export const REFERENCE_COSTS = [
  { match: /cataract/i, inr: 45000, label: 'cataract surgery at a private hospital' },
  { match: /ambulance/i, inr: 5000, label: 'road ambulance' },
  { match: /maternity|delivery|caesarean/i, inr: 80000, label: 'delivery at a private hospital' },
  { match: /dental/i, inr: 15000, label: 'dental procedure' },
  { match: /ayush|ayurveda|homeopath|unani|siddha/i, inr: 40000, label: 'AYUSH inpatient care' },
  { match: /dialy/i, inr: 30000, label: 'a month of dialysis' },
  { match: /cancer|oncology|chemo/i, inr: 300000, label: 'a course of cancer treatment' },
  { match: /joint replacement|knee|hip/i, inr: 250000, label: 'joint replacement surgery' },
];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function formatINR(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(value));
}

function referenceFor(clause) {
  const hay = `${clause.title || ''} ${clause.applies_to || ''} ${clause.verbatim_text || ''}`;
  return REFERENCE_COSTS.find((r) => r.match.test(hay)) || null;
}

function roomish(clause) {
  return /room|icu|iccu|intensive|boarding|nursing/i.test(`${clause.type} ${clause.applies_to || ''} ${clause.title || ''}`);
}

/**
 * Compute what a clause can cost the policyholder, with the formula shown to
 * the user and every assumption named.
 */
export function computeExposure(clause, ctx) {
  const S = num(ctx.sumInsuredInr) || 0;
  const A = { ...DEFAULT_ASSUMPTIONS, ...(ctx.assumptions || {}) };
  const pct = num(clause.percent);
  const amt = num(clause.amount_inr);
  const type = clause.type || 'other';
  const base = { exposure_inr: 0, formula: '', assumptions: [], bucket: 'every_claim', trigger: null };

  const asPercentOfSum = (p) => Math.round((p / 100) * S);

  if (type === 'co_pay') {
    if (!pct) return { ...base, formula: 'Co-payment stated without a percentage.', bucket: 'every_claim' };
    const exposure = Math.min(asPercentOfSum(pct), S);
    return {
      ...base,
      exposure_inr: exposure,
      formula: `${pct}% co-pay × ${formatINR(S)} sum insured = ${formatINR(exposure)} out of your pocket`,
      assumptions: ['a claim that uses the full sum insured'],
    };
  }

  if (type === 'room_rent_cap' || (type === 'sub_limit' && roomish(clause) && (pct || amt))) {
    const capFromPct = pct ? (pct / 100) * S : Infinity;
    const cap = Math.min(capFromPct, amt ?? Infinity);
    if (!Number.isFinite(cap) || cap <= 0) {
      return { ...base, formula: 'Room rent limit stated without a usable cap.' };
    }
    const isIcu = /icu|iccu|intensive/i.test(`${clause.applies_to || ''} ${clause.title || ''}`);
    const rate = isIcu ? A.icuRatePerDayInr : A.roomRatePerDayInr;
    const days = isIcu ? A.icuDays : A.stayDays;
    const associated = rate * A.associatedMultiple;
    const billed = (rate + associated) * days;
    const factor = Math.min(1, cap / rate);
    const paid = Math.round(billed * factor);
    const exposure = Math.round(billed - paid);
    return {
      ...base,
      exposure_inr: exposure,
      formula:
        `cap ${formatINR(cap)}/day against a ${formatINR(rate)}/day ${isIcu ? 'ICU' : 'room'} for ${days} days ` +
        `with ${formatINR(associated)}/day of associated costs: insurer pays ${formatINR(paid)} of ${formatINR(billed)}, ` +
        `you pay ${formatINR(exposure)}`,
      assumptions: [
        `${formatINR(rate)}/day ${isIcu ? 'ICU' : 'room'} in a metro private hospital`,
        `${days} ${isIcu ? 'ICU' : 'room'} days`,
        'associated medical costs at 2.5× the room rate',
      ],
    };
  }

  if (type === 'sub_limit') {
    const cap = amt ?? (pct ? asPercentOfSum(pct) : null);
    if (!cap) return { ...base, formula: 'Sub-limit stated without a usable cap.' };
    const ref = referenceFor(clause);
    if (!ref) {
      return {
        ...base,
        exposure_inr: 0,
        formula: `cap of ${formatINR(cap)}; what it costs you depends on the final bill`,
        assumptions: ['no reference cost for this treatment'],
      };
    }
    const exposure = Math.max(0, ref.inr - cap);
    return {
      ...base,
      exposure_inr: exposure,
      formula:
        `cap of ${formatINR(cap)} against a typical ${formatINR(ref.inr)} ${ref.label}: ` +
        `you pay ${formatINR(exposure)} of the bill`,
      assumptions: [`reference cost: ${formatINR(ref.inr)} for ${ref.label}`],
    };
  }

  if (type === 'deductible') {
    const exposure = amt ?? (pct ? asPercentOfSum(pct) : 0);
    return {
      ...base,
      exposure_inr: Math.min(exposure, S || exposure),
      formula: `${formatINR(exposure)} deductible comes off every claim before the insurer pays`,
      assumptions: ['one claim in the policy year'],
    };
  }

  if (type === 'premium_or_fee' || type === 'penalty') {
    const exposure = amt ?? (pct ? asPercentOfSum(pct) : 0);
    return {
      ...base,
      exposure_inr: exposure,
      formula: `${formatINR(exposure)} charged to you under this clause`,
      assumptions: [],
    };
  }

  if (type === 'waiting_period') {
    const months = num(clause.duration_months);
    const days = num(clause.duration_days);
    const span = months ? `${months} months` : days ? `${days} days` : 'a stated period';
    return {
      ...base,
      exposure_inr: S,
      bucket: 'rejection_risk',
      trigger: `no cover for ${span}`,
      formula: months || days
        ? `a claim inside the ${span} waiting period pays nothing, so the whole ${formatINR(S)} is at stake`
        : `a claim inside the waiting period pays nothing, so the whole ${formatINR(S)} is at stake`,
      assumptions: ['a claim falls inside the waiting period'],
    };
  }

  if (type === 'exclusion') {
    return {
      ...base,
      exposure_inr: S,
      bucket: 'rejection_risk',
      trigger: 'excluded treatment',
      formula: `this treatment is never covered, so its whole cost falls on you, up to ${formatINR(S)}`,
      assumptions: [],
    };
  }

  if (type === 'claim_condition' || type === 'network_restriction' || type === 'pro_rata') {
    return {
      ...base,
      exposure_inr: 0,
      bucket: 'rejection_risk',
      trigger: type === 'network_restriction' ? 'cashless only in network' : 'condition on the claim',
      formula:
        type === 'pro_rata'
          ? 'amplifies the room rent cap: the insurer pro-rates the whole bill, not just the room charge'
          : 'a condition you must meet for the claim to be paid at all',
      assumptions: [],
    };
  }

  return { ...base, formula: 'flagged by the extractor; no rupee effect could be computed' };
}

/** Attach exposure and rank. The top of this list is what the verdict speaks. */
export function priceClauses(clauses, ctx) {
  const priced = clauses.map((c) => {
    const e = computeExposure(c, ctx);
    return { ...c, ...e };
  });
  priced.sort((a, b) => {
    if (b.exposure_inr !== a.exposure_inr) return b.exposure_inr - a.exposure_inr;
    const rank = (x) => (x.bucket === 'every_claim' ? 0 : 1);
    return rank(a) - rank(b);
  });
  // Two clauses can describe the same cost driver (a co-payment stated twice).
  // Sum each distinct driver once so the headline total is not double counted.
  const drivers = new Map();
  for (const c of priced) {
    if (c.bucket !== 'every_claim' || c.exposure_inr <= 0) continue;
    const key = c.amount_inr
      ? `${c.type}|amt:${c.amount_inr}`
      : `${c.type}|pct:${c.percent ?? ''}`;
    drivers.set(key, Math.max(drivers.get(key) || 0, c.exposure_inr));
  }
  const total = [...drivers.values()].reduce((a, b) => a + b, 0);
  const everyClaim = priced.filter((c) => c.bucket === 'every_claim' && c.exposure_inr > 0);
  const focus = (everyClaim.length ? everyClaim : priced).slice(0, 3).map((c) => c.id);
  return {
    clauses: priced,
    total_every_claim_inr: total,
    top_ids: focus,
  };
}
