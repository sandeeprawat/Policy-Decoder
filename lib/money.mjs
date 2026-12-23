// Every rupee figure the app shows is computed here, in code. The language
// model is never asked to do arithmetic and is never allowed to state a number
// that this module did not produce.

export const DEFAULT_ASSUMPTIONS = {
  roomRatePerDayInr: 8000,
  stayDays: 4,
  icuRatePerDayInr: 18000,
  icuDays: 2,
  associatedMultiple: 2.5, // surgeon, OT, nursing and diagnostics, as a multiple of the room rate
  defaultMonthlyRentInr: 30000,
  defaultMonthlySalaryInr: 100000,
  defaultRemainingYears: 2,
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

  const monthlyRent = num(ctx.monthlyRentInr) || A.defaultMonthlyRentInr;
  const monthlySalary = num(ctx.monthlySalaryInr) || A.defaultMonthlySalaryInr;
  const principal = num(ctx.principalInr) || num(ctx.sumInsuredInr) || 0;
  const months = num(clause.duration_months);
  const years = num(ctx.tenureMonths) ? num(ctx.tenureMonths) / 12 : A.defaultRemainingYears;

  if (type === 'security_deposit') {
    const deposit = amt ?? (months ? months * monthlyRent : null);
    if (!deposit) return { ...base, formula: 'Deposit mentioned without a figure.' };
    return {
      ...base,
      exposure_inr: deposit,
      formula: `${formatINR(deposit)} held by the landlord until you leave, and refundable only on the terms in this clause`,
      assumptions: months ? [`${months} months of rent at ${formatINR(monthlyRent)}`] : ['rent taken from the agreement'],
    };
  }

  if (type === 'notice_period' || type === 'lock_in') {
    const base0 = num(ctx.monthlyRentInr) ? monthlyRent : monthlySalary;
    const label = num(ctx.monthlyRentInr) ? 'rent' : 'salary';
    if (!months && !amt && !pct) return { ...base, formula: 'Notice or lock-in stated without a duration.' };
    const exposure = amt ?? (months ? months * base0 : Math.round((pct / 100) * base0 * 12));
    return {
      ...base,
      exposure_inr: exposure,
      formula:
        type === 'lock_in'
          ? `leaving before the lock-in ends costs ${months ? `${months} months` : 'the stated period'} of ${label}: ${formatINR(exposure)}`
          : `${months ? `${months} months` : 'the stated period'} of ${label} payable if the agreement ends early: ${formatINR(exposure)}`,
      assumptions: [`${label} taken as ${formatINR(base0)} a month`],
    };
  }

  if (type === 'rent_escalation') {
    if (!pct) return { ...base, formula: 'Escalation mentioned without a percentage.' };
    const exposure = Math.round((pct / 100) * monthlyRent * 12 * years);
    return {
      ...base,
      exposure_inr: exposure,
      formula: `${pct}% a year on ${formatINR(monthlyRent)} rent, over ${Math.round(years * 10) / 10} years = ${formatINR(exposure)} more than today's rent`,
      assumptions: [`rent ${formatINR(monthlyRent)} a month`, `${years} years remaining`],
    };
  }

  if (type === 'maintenance_charge') {
    const monthly = amt ?? (pct ? Math.round((pct / 100) * monthlyRent) : null);
    if (!monthly) return { ...base, formula: 'Maintenance passed to you with no figure or cap.' };
    return {
      ...base,
      exposure_inr: monthly * 12,
      formula: `${formatINR(monthly)} a month of maintenance you carry = ${formatINR(monthly * 12)} a year`,
      assumptions: ['twelve months of charges'],
    };
  }

  if (type === 'processing_fee' || type === 'prepayment_penalty' || type === 'penal_interest' || type === 'brokerage') {
    const exposure = amt ?? (pct ? Math.round((pct / 100) * (principal || monthlyRent * 12)) : 0);
    return {
      ...base,
      exposure_inr: exposure,
      formula: amt
        ? `${formatINR(amt)} charged to you under this clause`
        : `${pct}% of ${formatINR(principal || monthlyRent * 12)} = ${formatINR(exposure)}`,
      assumptions: principal ? ['charged on the full amount'] : [],
    };
  }

  if (type === 'bond_or_training_cost' || type === 'clawback') {
    const exposure = amt ?? (pct ? Math.round((pct / 100) * monthlySalary * 12) : 0);
    return {
      ...base,
      exposure_inr: exposure,
      formula: amt
        ? `${formatINR(amt)} you repay if you leave or the condition triggers`
        : `${pct}% of a year's pay = ${formatINR(exposure)} you repay`,
      assumptions: [`salary ${formatINR(monthlySalary)} a month`],
    };
  }

  if (type === 'non_compete' || type === 'probation') {
    const exposure = amt ?? (months ? months * monthlySalary : Math.round(monthlySalary * 3));
    return {
      ...base,
      exposure_inr: exposure,
      bucket: 'income_at_risk',
      formula:
        type === 'non_compete'
          ? `${months ? `${months} months` : 'the stated period'} in which you cannot work for a competitor, worth ${formatINR(exposure)} of pay`
          : `${months ? `${months} months` : 'the stated period'} of probation with shorter notice, worth ${formatINR(exposure)} of pay`,
      assumptions: [`salary ${formatINR(monthlySalary)} a month`],
    };
  }

  if (type === 'variable_pay') {
    if (!pct) return { ...base, formula: 'Variable pay mentioned without a share.' };
    const exposure = Math.round((pct / 100) * monthlySalary * 12);
    return {
      ...base,
      exposure_inr: exposure,
      bucket: 'income_at_risk',
      formula: `${pct}% of pay is variable, so ${formatINR(exposure)} of a year's pay is not guaranteed`,
      assumptions: [`salary ${formatINR(monthlySalary)} a month`],
    };
  }

  if (type === 'late_fee') {
    const exposure = amt ?? (pct ? Math.round((pct / 100) * monthlyRent) : 0);
    return {
      ...base,
      exposure_inr: exposure,
      formula: amt ? `${formatINR(amt)} charged each time a payment is late` : `${pct}% of the monthly amount = ${formatINR(exposure)}`,
      assumptions: [],
    };
  }

  if (type === 'interest_rate') {
    const exposure = pct ? Math.round((pct / 100) * principal * years) : 0;
    return {
      ...base,
      exposure_inr: exposure,
      formula: pct ? `${pct}% on ${formatINR(principal)} over ${years} years = ${formatINR(exposure)} of interest` : 'Rate stated without a figure.',
      assumptions: [`${years} years`, 'flat interest, not reducing balance'],
    };
  }

  if (type === 'insurance_bundling' || type === 'collateral' || type === 'ltv_cap') {
    const exposure = amt ?? 0;
    return {
      ...base,
      exposure_inr: exposure,
      bucket: 'rejection_risk',
      trigger: type === 'insurance_bundling' ? 'insurance sold with the loan' : type === 'collateral' ? 'asset pledged' : 'loan-to-value limit',
      formula:
        type === 'insurance_bundling'
          ? 'a policy sold alongside the loan adds a premium you did not ask for'
          : type === 'collateral'
            ? 'the asset you pledge can be taken if you default'
            : 'caps how much of the property value you can borrow',
      assumptions: [],
    };
  }

  if (type === 'ip_assignment' || type === 'termination' || type === 'entry_rights' || type === 'restoration' || type === 'sublet' || type === 'relocation' || type === 'overtime' || type === 'arbitration') {
    const labels = {
      ip_assignment: 'everything you create may belong to the employer',
      termination: 'how the other side can end the agreement',
      entry_rights: 'the landlord can enter the premises',
      restoration: 'you must restore the property at your own cost',
      sublet: 'subletting is restricted',
      relocation: 'you can be moved to another location',
      overtime: 'extra hours with no extra pay',
      arbitration: 'disputes go to arbitration, which costs money and limits court',
    };
    const exposure = amt ?? 0;
    return {
      ...base,
      exposure_inr: exposure,
      bucket: 'rejection_risk',
      trigger: labels[type],
      formula: exposure ? `${formatINR(exposure)} exposure under this clause` : labels[type],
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
  const incomeDrivers = new Map();
  for (const c of priced) {
    if (c.bucket !== 'income_at_risk' || c.exposure_inr <= 0) continue;
    const key = `${c.type}|${c.amount_inr ?? ''}|${c.percent ?? ''}`;
    incomeDrivers.set(key, Math.max(incomeDrivers.get(key) || 0, c.exposure_inr));
  }
  const incomeTotal = [...incomeDrivers.values()].reduce((a, b) => a + b, 0);
  const everyClaim = priced.filter((c) => c.bucket === 'every_claim' && c.exposure_inr > 0);
  const focus = (everyClaim.length ? everyClaim : priced).slice(0, 3).map((c) => c.id);
  return {
    clauses: priced,
    total_every_claim_inr: total,
    total_income_at_risk_inr: incomeTotal,
    top_ids: focus,
  };
}
