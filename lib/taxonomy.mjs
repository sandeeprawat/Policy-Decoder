// Per-document-type knowledge: what clauses matter, what is normal, and what
// counts as a red flag. Nothing here calls an API; it is all code and data, so
// it can be reasoned about and tested without spending credit.

export const DOC_TYPES = ['health_insurance', 'loan', 'rental_agreement', 'job_offer', 'other'];

export const DOC_LABELS = {
  health_insurance: {
    name: 'Health insurance policy',
    short: 'insurance',
    exposureLabel: 'Worst case out of pocket',
    payer: 'you pay',
    atStake: 'at stake',
    subject: 'policy',
  },
  loan: {
    name: 'Loan agreement',
    short: 'loan',
    exposureLabel: 'Worst case over the loan',
    payer: 'you pay',
    atStake: 'at stake',
    subject: 'loan',
  },
  rental_agreement: {
    name: 'Rental agreement',
    short: 'rental',
    exposureLabel: 'Money at risk',
    payer: 'you pay',
    atStake: 'at stake',
    subject: 'tenancy',
  },
  job_offer: {
    name: 'Job offer',
    short: 'job offer',
    exposureLabel: 'Money at risk',
    payer: 'you lose',
    atStake: 'at stake',
    subject: 'employment',
  },
  other: {
    name: 'Document',
    short: 'document',
    exposureLabel: 'Worst case out of pocket',
    payer: 'you pay',
    atStake: 'at stake',
    subject: 'document',
  },
};

// Clause types each document type is judged on, with a weight for the red-flag
// score. A clause type outside this list still gets priced, just not scored.
export const TAXONOMY = {
  health_insurance: [
    ['waiting_period', 3],
    ['room_rent_cap', 3],
    ['co_pay', 3],
    ['sub_limit', 3],
    ['deductible', 2],
    ['exclusion', 3],
    ['pro_rata', 1],
    ['claim_condition', 1],
    ['network_restriction', 1],
    ['premium_or_fee', 1],
  ],
  loan: [
    ['processing_fee', 3],
    ['prepayment_penalty', 3],
    ['penal_interest', 3],
    ['late_fee', 2],
    ['insurance_bundling', 3],
    ['ltv_cap', 1],
    ['collateral', 2],
    ['interest_rate', 2],
    ['premium_or_fee', 1],
    ['penalty', 2],
    ['exclusion', 2],
  ],
  rental_agreement: [
    ['security_deposit', 3],
    ['notice_period', 3],
    ['lock_in', 3],
    ['rent_escalation', 3],
    ['maintenance_charge', 2],
    ['late_fee', 2],
    ['termination', 2],
    ['restoration', 2],
    ['entry_rights', 1],
    ['brokerage', 2],
    ['sublet', 1],
    ['penalty', 2],
  ],
  job_offer: [
    ['bond_or_training_cost', 3],
    ['non_compete', 3],
    ['notice_period', 3],
    ['probation', 2],
    ['variable_pay', 2],
    ['clawback', 3],
    ['ip_assignment', 2],
    ['termination', 2],
    ['relocation', 1],
    ['overtime', 1],
    ['arbitration', 1],
    ['penalty', 1],
  ],
  other: [],
};

// "Normal" for a document type, used to flag unusual terms. Each rule is
// [clauseType, predicate, label]. Predicates read the priced clause.
export const NORMAL_BANDS = {
  rental_agreement: [
    ['security_deposit', (c) => (c.duration_months || 0) > 2 || (c.amount_inr || 0) > 0 && (c.percent || 0) > 20, 'deposit above the two months most agreements ask for'],
    ['notice_period', (c) => (c.duration_months || 0) > 2, 'notice period longer than two months'],
    ['lock_in', (c) => (c.duration_months || 0) > 6, 'lock-in longer than six months'],
    ['rent_escalation', (c) => (c.percent || 0) > 10, 'rent escalation above 10% a year'],
    ['maintenance_charge', (c) => !c.amount_inr && !c.percent, 'maintenance left open with no cap'],
    ['entry_rights', () => true, 'landlord entry rights written into the agreement'],
    ['brokerage', (c) => (c.percent || 0) > 0 || (c.amount_inr || 0) > 0, 'brokerage charged to the tenant'],
  ],
  job_offer: [
    ['bond_or_training_cost', () => true, 'a bond or training cost you repay if you leave'],
    ['non_compete', (c) => (c.duration_months || 0) > 6, 'non-compete longer than six months'],
    ['notice_period', (c) => (c.duration_months || 0) > 3, 'notice period longer than three months'],
    ['probation', (c) => (c.duration_months || 0) > 6, 'probation longer than six months'],
    ['variable_pay', (c) => (c.percent || 0) > 30, 'more than 30% of pay is variable'],
    ['clawback', () => true, 'a clawback on money already paid'],
    ['ip_assignment', () => true, 'assignment of everything you create, on and off the job'],
  ],
  loan: [
    ['processing_fee', (c) => (c.percent || 0) > 2, 'processing fee above 2% of the loan'],
    ['prepayment_penalty', (c) => (c.percent || 0) > 0 || (c.amount_inr || 0) > 0, 'a charge for paying the loan off early'],
    ['penal_interest', (c) => (c.percent || 0) > 2, 'penal interest above 2% a month'],
    ['insurance_bundling', () => true, 'insurance bundled into the loan'],
    ['collateral', () => true, 'collateral pledged'],
  ],
  health_insurance: [
    ['co_pay', (c) => (c.percent || 0) > 10, 'co-payment above the 10% most policies ask'],
    ['waiting_period', (c) => (c.duration_months || 0) >= 36, 'waiting period of three years or more'],
    ['room_rent_cap', (c) => (c.percent || 0) > 0 && (c.percent || 0) < 1, 'room rent cap below 1% of the sum insured a day'],
    ['sub_limit', (c) => !c.amount_inr && !c.percent, 'a sub-limit with no figure attached'],
  ],
  other: [],
};

const TYPE_WORDS = {
  rental_agreement: [
    'lease', 'rent', 'tenant', 'landlord', 'licensor', 'licensee', 'security deposit', 'premises', 'monthly rent',
    'vacate', 'tenancy', 'lessor', 'lessee',
  ],
  job_offer: [
    'employment', 'employer', 'employee', 'salary', 'ctc', 'probation', 'designation', 'appointment', 'notice period',
    'compensation', 'joining', 'variable pay', 'designation',
  ],
  loan: ['loan', 'borrower', 'lender', 'emi', 'interest rate', 'sanction', 'repayment', 'prepayment', 'foreclosure', 'hypothec'],
  health_insurance: [
    'insured', 'insurer', 'sum insured', 'hospitalisation', 'hospitalization', 'policy', 'premium', 'claim',
    'waiting period', 'room rent', 'co-pay', 'co-payment', 'irdai',
  ],
};

/**
 * Deterministic classifier over the extracted titles and clause text. Used when
 * the extractor returns "other", and as a cross-check on what it returned.
 */
export function classify(texts, extracted, override) {
  const hay = texts.join(' ').toLowerCase();
  const scores = {};
  for (const [type, words] of Object.entries(TYPE_WORDS)) {
    scores[type] = words.reduce((n, w) => (hay.includes(w) ? n + 1 : n), 0);
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  // A type the visitor picked outranks both the extractor and the keywords.
  if (override && override !== 'other') return { type: override, source: 'user', scores };
  const [best, bestScore] = ranked[0];
  const [, secondScore] = ranked[1] || ['', 0];
  if (extracted && extracted !== 'other' && scores[extracted] >= bestScore - 1) {
    return { type: extracted, source: 'extractor', scores };
  }
  if (bestScore >= 3 && bestScore > secondScore) return { type: best, source: 'classifier', scores };
  if (extracted && extracted !== 'other') return { type: extracted, source: 'extractor', scores };
  return { type: 'other', source: 'fallback', scores };
}

/** Red flags for one priced clause list, plus a 0-100 score. */
export function redFlags(type, clauses) {
  const bands = NORMAL_BANDS[type] || [];
  const weights = new Map(TAXONOMY[type] || []);
  const flags = [];
  let weightHit = 0;
  let weightTotal = 0;
  for (const [clauseType, weight] of weights) {
    const matching = clauses.filter((c) => c.type === clauseType);
    if (!matching.length) continue;
    weightTotal += weight;
    const rules = bands.filter((b) => b[0] === clauseType);
    let hit = false;
    for (const c of matching) {
      for (const [, predicate, label] of rules) {
        if (predicate(c)) {
          flags.push({ clause_id: c.id, page: c.page, type: clauseType, label, exposure_inr: c.exposure_inr });
          hit = true;
          break;
        }
      }
    }
    if (hit) weightHit += weight;
  }
  // One entry per distinct issue, not per clause. A rental agreement with four
  // maintenance clauses produced the same "maintenance left open with no cap"
  // line four times, which reads as a machine repeating itself and buries the
  // findings that are actually different. Each entry now names every clause and
  // every page it covers.
  const grouped = [];
  const byLabel = new Map();
  for (const f of flags) {
    const seen = byLabel.get(f.label);
    if (seen) {
      if (!seen.clause_ids.includes(f.clause_id)) seen.clause_ids.push(f.clause_id);
      if (f.page && !seen.pages.includes(f.page)) seen.pages.push(f.page);
      seen.exposure_inr = Math.max(seen.exposure_inr || 0, f.exposure_inr || 0) || null;
      continue;
    }
    const entry = {
      label: f.label,
      type: f.type,
      clause_ids: [f.clause_id],
      pages: f.page ? [f.page] : [],
      page: f.page,
      clause_id: f.clause_id,
      exposure_inr: f.exposure_inr || null,
    };
    byLabel.set(f.label, entry);
    grouped.push(entry);
  }
  const score = weightTotal ? Math.round((weightHit / weightTotal) * 100) : 0;
  return { flags: grouped, score, checks: weightTotal };
}
