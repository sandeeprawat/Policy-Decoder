// Prompt construction and the guards around the language model.
// The model writes words. It does not write arithmetic: every rupee amount it
// may use is either printed in the document or computed in code, and an answer
// that invents a number is rejected and replaced.

import { formatINR } from './money.mjs';
import { languageFor } from './languages.mjs';

const TYPE_LABEL = {
  security_deposit: 'security deposit',
  notice_period: 'notice period',
  lock_in: 'lock-in',
  rent_escalation: 'rent escalation',
  maintenance_charge: 'maintenance charge',
  entry_rights: 'landlord entry rights',
  restoration: 'restoration obligation',
  brokerage: 'brokerage',
  sublet: 'subletting restriction',
  processing_fee: 'processing fee',
  prepayment_penalty: 'prepayment penalty',
  penal_interest: 'penal interest',
  late_fee: 'late fee',
  interest_rate: 'interest rate',
  insurance_bundling: 'bundled insurance',
  ltv_cap: 'loan-to-value cap',
  collateral: 'collateral',
  bond_or_training_cost: 'bond or training cost',
  non_compete: 'non-compete',
  probation: 'probation',
  variable_pay: 'variable pay',
  clawback: 'clawback',
  ip_assignment: 'intellectual property assignment',
  termination: 'termination',
  relocation: 'relocation',
  overtime: 'overtime',
  arbitration: 'arbitration',
  co_pay: 'co-payment',
  room_rent_cap: 'room rent cap',
  sub_limit: 'sub-limit',
  deductible: 'deductible',
  waiting_period: 'waiting period',
  exclusion: 'exclusion',
  claim_condition: 'claim condition',
  pro_rata: 'pro-rata rule',
  network_restriction: 'network restriction',
  premium_or_fee: 'fee or charge',
  penalty: 'penalty',
  other: 'other condition',
};

const TYPE_LABEL_HI = {
  security_deposit: 'सिक्योरिटी डिपॉज़िट',
  notice_period: 'नोटिस पीरियड',
  lock_in: 'लॉक-इन',
  rent_escalation: 'किराए की बढ़ोतरी',
  maintenance_charge: 'मेंटेनेंस खर्च',
  entry_rights: 'मकान मालिक के प्रवेश का अधिकार',
  restoration: 'मरम्मत की शर्त',
  brokerage: 'ब्रोकरेज',
  sublet: 'सबलेट की शर्त',
  processing_fee: 'प्रोसेसिंग फीस',
  prepayment_penalty: 'प्रीपेमेंट पेनल्टी',
  penal_interest: 'पेनल इंटरेस्ट',
  late_fee: 'लेट फीस',
  interest_rate: 'ब्याज दर',
  insurance_bundling: 'लोन के साथ बीमा',
  ltv_cap: 'लोन-टू-वैल्यू सीमा',
  collateral: 'गिरवी',
  bond_or_training_cost: 'बॉन्ड या ट्रेनिंग खर्च',
  non_compete: 'नॉन-कॉम्पिट',
  probation: 'प्रोबेशन',
  variable_pay: 'वेरिएबल पे',
  clawback: 'क्लॉबैक',
  ip_assignment: 'आईपी अधिकार',
  termination: 'टर्मिनेशन',
  relocation: 'रिलोकेशन',
  overtime: 'ओवरटाइम',
  arbitration: 'आर्बिट्रेशन',
  co_pay: 'को-पे',
  room_rent_cap: 'कमरे के किराए की सीमा',
  sub_limit: 'सब-लिमिट',
  deductible: 'डिडक्टिबल',
  waiting_period: 'वेटिंग पीरियड',
  exclusion: 'एक्सक्लूज़न',
  claim_condition: 'क्लेम की शर्त',
  pro_rata: 'प्रो-रेटा नियम',
  network_restriction: 'नेटवर्क की शर्त',
  premium_or_fee: 'फीस',
  penalty: 'पेनल्टी',
  other: 'शर्त',
};

export function allowedNumbers(analysis) {
  const set = new Set();
  const add = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) set.add(String(Math.round(v)));
  };
  const addFromText = (text) => {
    for (const raw of String(text || '').match(/\d[\d,]*/g) || []) {
      const n = Number(raw.replace(/,/g, ''));
      if (Number.isFinite(n)) set.add(String(Math.round(n)));
    }
  };
  add(analysis.document.sum_insured_inr);
  add(analysis.total_every_claim_inr);
  for (const c of analysis.clauses) {
    add(c.exposure_inr);
    add(c.percent);
    add(c.amount_inr);
    add(c.duration_months);
    add(c.duration_days);
    // Any number the document itself prints is fair game: clause numbers,
    // stated limits, waiting periods. Anything else is the model inventing.
    addFromText(c.text);
    addFromText(c.number);
  }
  return set;
}

function clausePayload(clauses) {
  return clauses.map((c) => ({
    clause_id: c.id,
    clause_number: c.number,
    title: c.title,
    type: TYPE_LABEL[c.type] || c.type,
    page: c.page,
    text: (c.text || '').slice(0, 420),
    exposure_inr: c.exposure_inr,
    exposure_display: formatINR(c.exposure_inr),
    formula: c.formula,
    bucket: c.bucket,
  }));
}

const KIND_WORDS = {
  health_insurance: 'insurance policy',
  loan: 'loan agreement',
  rental_agreement: 'rental agreement',
  job_offer: 'job offer',
  other: 'document',
};

const HOUSE_RULES =
  'You explain an Indian contract to the person who signed it: an insurance policy, a loan agreement, a rental ' +
  'agreement or a job offer. ' +
  'You are given clauses already extracted from the document, with the rupee exposure already computed in code. ' +
  'Rules: never calculate a rupee amount yourself; never state a number that is not in allowed_numbers; ' +
  'never invent a clause; refer to clauses only by their clause_id. ' +
  'If a clause states no percentage or amount, describe what it requires and never supply a limit that is not in its text.';

function languageDirective(lang) {
  const L = languageFor(lang);
  if (L.code === 'en-IN') {
    return ' Write in English, in plain Indian English, short sentences, no jargon.';
  }
  return (
    ` Write in ${L.english} (${L.code}), using ${L.script} script for every word. Every letter must be ${L.script}: ` +
    'no Devanagari unless the language is Hindi or Marathi, no Latin letters except a brand name or a form number ' +
    'printed that way in the document, and never a sentence in another Indian language. ' +
    'Do not open with a greeting in any language.'
  );
}

// What this document is, whose side it is read from, and what that reader
// actually cares about. Keeps the model on the two situations the product is
// about instead of writing generic clause commentary.
function scenarioBrief(analysis) {
  const s = analysis.scenario;
  if (!s) return '';
  if (s.key === 'rental_agreement') {
    return (
      ' This is a rental agreement and the reader is the tenant. Speak to what a tenant loses: the deposit they hand ' +
      'over and how it comes back, the lock-in and what leaving early costs, the rent increase across the term, the ' +
      'notice they must give, and which running costs are theirs rather than the landlord\'s.'
    );
  }
  if (s.key === 'loan') {
    return (
      ' This is a loan agreement and the reader is the borrower. Speak to what the credit really costs: the real ' +
      'annual cost once fees are inside it against the rate they advertised, the processing fee, the charge for ' +
      'paying it off early, penal interest if an instalment is missed, and any insurance bundled into the loan.'
    );
  }
  return '';
}

export function findingsMessages(analysis, lang = 'hi-IN') {
  const shortlist = analysis.clauses.slice(0, 8);
  const payload = {
    document: {
      kind: KIND_WORDS[analysis.document.type] || 'document',
      insurer_or_lender: analysis.document.insurer_or_lender,
      product: analysis.document.product_name,
      sum_insured_inr: analysis.document.sum_insured_inr,
      sum_insured_source: analysis.document.sum_insured_source,
    },
    clauses: clausePayload(shortlist),
    total_every_claim_inr: analysis.total_every_claim_inr,
    scenario: analysis.scenario || null,
    allowed_numbers: [...allowedNumbers(analysis)],
  };
  return [
    {
      role: 'system',
      content:
        HOUSE_RULES +
        ' For every clause you are given, why_it_costs is at most 40 words naming what it does to the money, and ' +
        'what_to_do is at most 25 words with one concrete action they can take before they sign, claim or move in. ' +
        'Write both in the language and script given at the end of this instruction. ' +
        'Return one finding per clause and no duplicates.' +
        scenarioBrief(analysis) +
        languageDirective(lang),
    },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

export function scriptMessages(analysis, lang = 'hi-IN') {
  const every = analysis.clauses.filter((c) => c.bucket === 'every_claim' && c.exposure_inr > 0).slice(0, 3);
  const focus = every.length ? every : analysis.clauses.filter((c) => c.exposure_inr > 0).slice(0, 3);
  const rejection = analysis.clauses.find((c) => c.bucket === 'rejection_risk' && c.exposure_inr > 0) || null;
  const payload = {
    document: { kind: KIND_WORDS[analysis.document.type] || 'document', product: analysis.document.product_name },
    sum_insured_inr: analysis.document.sum_insured_inr,
    clauses: clausePayload(focus.length ? focus : analysis.clauses.slice(0, 3)),
    also_mention: rejection ? clausePayload([rejection])[0] : null,
    scenario: analysis.scenario || null,
    allowed_numbers: [...allowedNumbers(analysis)],
  };
  return [
    {
      role: 'system',
      content:
        HOUSE_RULES +
        ' Write verdict_hi: a spoken script for a text-to-speech voice, 60 to 110 words, in the language and script ' +
        'given at the end of this instruction. ' +
        'Second person, calm and conversational, as if explaining to the person who signed it on a phone call. ' +
        'Open with the situation itself. Never greet, never say a policy number has been verified or checked, and never claim to have ' +
        'looked anything up: you only know these clauses. ' +
        'Name the clauses in the order given, largest amount first, by their subject, in the same language as the script. ' +
        'Never read a clause number or an internal clause id aloud: no digits with dots, no "clause 4.1", no "c3". ' +
        'Copy every amount exactly as exposure_display writes it, including the Indian grouping: never reformat or rescale it. ' +
        'State each amount once, as a single figure. Do not narrate the arithmetic, do not break an amount into parts, and do not ' +
        'restate a cap in words before the total. ' +
        'Describe each exposure_display amount as money the policyholder ' +
        'may have to pay out of their own pocket. Never describe that amount as a benefit, a limit or a sum insured. ' +
        'If also_mention is present, add one sentence after the three saying that this separate condition can reject a claim ' +
        'outright, with its trigger stated in the same language. Close with one sentence on what to check before signing, ' +
        'claiming or paying. ' +
        scenarioBrief(analysis) +
        languageDirective(lang) +
        ' No markdown, no bullet characters, no emoji.',
    },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

/**
 * The spoken follow-up. The model may only use the clauses it is given, must
 * name the ones it used, and must say so when the document does not answer the
 * question rather than reaching for general advice.
 */
export function askMessages(analysis, question, lang = 'hi-IN') {
  const payload = {
    document: {
      kind: KIND_WORDS[analysis.document.type] || 'document',
      product: analysis.document.product_name,
      scenario: analysis.scenario ? analysis.scenario.key : null,
    },
    question,
    // Every clause goes to the follow-up. The window used to stop at fourteen
    // and the clauses are ordered by exposure, so a question about the lock-in
    // clause - fifteenth in this document - was answered with "this document
    // does not cover it". A reader asks about the clause they are worried about,
    // not the one that costs the most.
    clauses: clausePayload(analysis.clauses.slice(0, 24)),
    allowed_numbers: [...allowedNumbers(analysis)],
  };
  return [
    {
      role: 'system',
      content:
        HOUSE_RULES +
        ' Answer only from the clauses supplied. If they do not answer the question, set in_document to false and say ' +
        'plainly that this document does not cover it, without giving general advice and without guessing. ' +
        'List in clause_ids every clause you used, exactly as supplied, and none you did not. ' +
        'In the spoken answer never say a clause id such as c3 and never read a clause number: name the subject and ' +
        'the page instead, for example "the condition on page 3 about the deposit". ' +
        'The answer is spoken aloud: at most 90 words, no markdown, no bullet characters, no clause numbers read as ' +
        'digits with dots, and every amount copied exactly as exposure_display writes it. ' +
        'Translate what the clause means; never paste the clause text or quote it in English. ' +
        'If the document states a percentage or a rule but no rupee figure, say what the rule is and say plainly that ' +
        'the amount depends on figures this document does not print, rather than inventing one.' +
        scenarioBrief(analysis) +
        languageDirective(lang),
    },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

/**
 * The repairs clash, found in code rather than asked of the model.
 *
 * A rent agreement that says in one clause that every repair and damage is the
 * tenant's and in another that bursting pipes, seepage and structural repairs
 * are the landlord's has contradicted itself, and that is the most expensive
 * ambiguity a tenant signs. The model pass missed it twice on a real deed - once
 * reporting nothing, once reporting an unrelated rent clause - so this one is
 * decided by reading the words: a clause that puts repairs on the tenant, and a
 * clause that puts the major ones on the landlord.
 */
const TENANT_BEAR = /(borne by the lessee|lessee shall bear|lessee.*at (his|their|its) own cost|tenant.*at (his|their|its) own cost|responsibility of the lessee)/i;
const LANDLORD_MAJOR = /(major repairs|structural repairs).{0,120}(lessor|landlord)|(lessor|landlord).{0,120}(major repairs|structural repairs)|bursting of pipes|seepage|seepages/i;

export function repairsContradiction(analysis) {
  if (analysis?.document?.type !== 'rental_agreement') return null;
  const clauses = analysis.clauses || [];
  const touchesRepairs = (c) => /repair|damage|maintenance/i.test(`${c.title || ''} ${c.text || ''}`);
  // The clause that carries the broadest tenant obligation wins: "all the
  // expenses on repairs and damages will be borne by the lessee" is the one a
  // tenant would point at, not a general maintenance line.
  const broadest = /all (the )?expenses on repairs|repairs and damages will be borne|all repairs.{0,60}(borne|paid)/i;
  const tenant =
    clauses.find((c) => touchesRepairs(c) && broadest.test(c.text || '')) ||
    clauses.find((c) => /repair/i.test(c.title || '') && TENANT_BEAR.test(c.text || '')) ||
    clauses.find((c) => touchesRepairs(c) && TENANT_BEAR.test(c.text || ''));
  const landlord = clauses.find(
    (c) => touchesRepairs(c) && LANDLORD_MAJOR.test(c.text || '') && c.id !== tenant?.id
  );
  if (!tenant || !landlord) return null;
  const exposure = Math.max(tenant.exposure_inr || 0, landlord.exposure_inr || 0) || null;
  return {
    clause_a_id: tenant.id,
    clause_b_id: landlord.id,
    issue:
      `One clause puts every repair and damage on the tenant; another puts major repairs - pipes, seepage, structural - ` +
      `on the landlord. Which one applies to a given repair is not settled by the agreement.`,
    consequence:
      'A leaking pipe or a seepage patch could be argued either way, and the tenant has no written answer to point at.',
    source: 'code',
    exposure_inr: exposure,
  };
}

export function contradictionMessages(analysis) {
  const payload = {
    document: { kind: KIND_WORDS[analysis.document.type] || 'document', product: analysis.document.product_name },
    clauses: analysis.clauses.map((c) => ({
      clause_id: c.id,
      clause_number: c.number,
      title: c.title,
      type: TYPE_LABEL[c.type] || c.type,
      page: c.page,
      text: (c.text || '').slice(0, 320),
      percent: c.percent,
      amount_inr: c.amount_inr,
      duration_months: c.duration_months,
    })),
  };
  // A rental agreement contradicts itself in its own way, and the insurance
  // wording below does not describe it: one clause can put every repair on the
  // tenant while another puts the structural ones on the landlord, which is the
  // single most expensive ambiguity in an Indian rent agreement. The tenant's
  // document gets the tenant's audit.
  const rental = analysis.document?.type === 'rental_agreement';
  const brief = rental
    ? 'You audit a residential rent agreement for internal contradictions. A contradiction is two clauses that allocate or ' +
      'impose the SAME obligation and disagree. Report only these four, and only when the two clauses genuinely conflict: ' +
      '(1) repairs and maintenance - one clause puts all repairs and damages on the tenant while another puts major or ' +
      'structural repairs (bursting pipes, seepage in walls or roof, wiring, leakage) on the landlord; (2) notice - two ' +
      'different notice periods, or one clause requiring written notice and another allowing termination without it; ' +
      '(3) deposit - the same deposit given two different amounts, or described as refundable in one place and adjustable at ' +
      'the landlord discretion in another; (4) rent - two different rent amounts, or two different escalation figures. ' +
      'These are NOT contradictions: a clause saying when rent is due against a clause saying what rent includes or excludes; ' +
      'a clause that adds a condition to another; two clauses about different charges; a clause that is merely silent. ' +
      'If none of the four is present, return an empty list - that is the normal answer. Do not invent clause ids. ' +
      'issue is at most 35 words naming both clauses and the two conflicting positions. consequence is at most 30 words on ' +
      'what the disagreement costs the tenant: the rupee exposure or the practical risk, no advice.'
    : 'You audit an insurance policy for internal contradictions. Report a conflict only when two clauses regulate the SAME thing ' +
        'and disagree: the same limit given two different values, two different waiting periods for the same condition, the same charge ' +
      'described two ways. Two clauses that set different limits on different things are not a contradiction, and neither is a clause ' +
      'that adds a condition to another. Do not report a clause against itself, do not invent clause ids, and when in doubt report ' +
      'nothing: an empty list is the normal answer for a clean document. issue is at most 35 words naming both values, and ' +
      'consequence is at most 30 words on what it costs the reader: the rupee exposure or the practical risk, no advice.';
  return [
    { role: 'system', content: brief },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

/** Numbers the model used that it was not allowed to use. */
export function inventedNumbers(text, allowed) {
  const found = String(text || '').match(/\d[\d,]*/g) || [];
  const bad = [];
  for (const raw of found) {
    const n = String(Math.round(Number(raw.replace(/,/g, ''))));
    if (!Number.isFinite(Number(n))) continue;
    if (!allowed.has(n)) bad.push(raw);
  }
  return [...new Set(bad)];
}

const tidy = (text) =>
  String(text || '')
    .replace(/\b(\w+)\s+\1\b/gi, '$1') // "is is unclear" -> "is unclear"
    .replace(/\s+/g, ' ')
    .trim();

export function keepKnownClauses(findings, analysis, allowed = null) {
  const known = new Set(analysis.clauses.map((c) => c.id));
  const seen = new Set();
  const kept = [];
  for (const f of Array.isArray(findings) ? findings : []) {
    if (!f || !known.has(f.clause_id) || seen.has(f.clause_id)) continue;
    const why = tidy(f.why_it_costs);
    const todo = tidy(f.what_to_do);
    // A finding may not carry a number that is neither printed in the document
    // nor computed by this app.
    if (allowed && (inventedNumbers(why, allowed).length || inventedNumbers(todo, allowed).length)) continue;
    seen.add(f.clause_id);
    kept.push({ clause_id: f.clause_id, why_it_costs: why, what_to_do: todo });
  }
  return kept;
}

const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'any', 'all', 'per', 'not', 'are', 'was', 'has', 'have',
  'expenses', 'expense', 'charges', 'charge', 'cost', 'costs', 'limit', 'limits', 'treatment', 'policy', 'claim',
  'claims', 'company', 'insured', 'person', 'hospital', 'hospitalisation', 'hospitalization', 'under', 'such',
]);

function subjectWords(clause) {
  const words = `${clause.title || ''} ${clause.applies_to || ''} ${clause.number || ''}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3 && !STOP.has(w));
  return new Set(words);
}

function sharesSubject(a, b) {
  const wa = subjectWords(a);
  for (const w of subjectWords(b)) if (wa.has(w)) return true;
  return false;
}

export function keepKnownContradictions(list, analysis) {
  const byId = new Map(analysis.clauses.map((c) => [c.id, c]));
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((x) => {
    if (!x || !byId.has(x.clause_a_id) || !byId.has(x.clause_b_id)) return false;
    if (x.clause_a_id === x.clause_b_id) return false;
    const a = byId.get(x.clause_a_id);
    const b = byId.get(x.clause_b_id);
    // Two clauses that state the same figures are a duplicate, not a conflict.
    if (a.percent === b.percent && a.amount_inr === b.amount_inr && a.duration_months === b.duration_months) return false;
    // And an "issue" whose two quoted values are equal is not a disagreement.
    const numbers = (String(x.issue || '').match(/\d+(?:\.\d+)?/g) || []).map(String);
    if (numbers.length >= 2 && new Set(numbers).size === 1) return false;
    // Two clauses about different things (room rent vs ICU, ambulance vs
    // cataract) are not in conflict just because their numbers differ.
    if (!sharesSubject(a, b)) return false;
    const key = [x.clause_a_id, x.clause_b_id].sort().join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Deterministic Hindi script used when the model's script cannot be trusted
 * (an invented number, an empty answer, or a failed call). Same numbers,
 * code-composed words.
 */
const OPENING_HI = {
  health_insurance: 'आपकी पॉलिसी में तीन शर्तें आपकी जेब पर सबसे भारी पड़ती हैं।',
  loan: 'आपके लोन में तीन शर्तें आपकी जेब पर सबसे भारी पड़ती हैं।',
  rental_agreement: 'आपके रेंट एग्रीमेंट में तीन शर्तें आपकी जेब पर सबसे भारी पड़ती हैं।',
  job_offer: 'आपके ऑफर लेटर में तीन शर्तें आपके लिए सबसे भारी पड़ती हैं।',
  other: 'इस दस्तावेज़ में तीन शर्तें आपकी जेब पर सबसे भारी पड़ती हैं।',
};

const CLOSING_HI = {
  health_insurance: 'इसलिए दावा करने से पहले इन शर्तों को अस्पताल और बीमा कंपनी से लिखित में पूछ लें।',
  loan: 'इसलिए हस्ताक्षर से पहले इन शर्तों को बैंक से लिखित में पूछ लें।',
  rental_agreement: 'इसलिए एग्रीमेंट साइन करने से पहले इन शर्तों को मकान मालिक से लिखित में पूछ लें।',
  job_offer: 'इसलिए जॉइन करने से पहले इन शर्तों को कंपनी से लिखित में पूछ लें।',
  other: 'इसलिए हस्ताक्षर से पहले इन शर्तों को लिखित में पूछ लें।',
};

export function fallbackVerdictHindi(analysis) {
  const type = analysis.document.type || 'other';
  const cash = analysis.clauses.filter((c) => c.bucket === 'every_claim' && c.exposure_inr > 0);
  const top = (cash.length ? cash : analysis.clauses.filter((c) => c.exposure_inr > 0)).slice(0, 3);
  if (!top.length) {
    return (
      'इस दस्तावेज़ में पैसे की दृष्टि से कोई बड़ी शर्त नहीं मिली। ' +
      'फिर भी हस्ताक्षर करने से पहले एक बार लिखित में पुष्टि कर लें।'
    );
  }
  const ord = ['पहली', 'दूसरी', 'तीसरी'];
  const parts = top.map((c, i) => {
    const label = TYPE_LABEL_HI[c.type] || 'शर्त';
    const amount = formatINR(c.exposure_inr);
    const trigger = c.trigger ? `${c.trigger}, ` : '';
    return `${ord[i]} शर्त, ${label}: ${trigger}इससे आपको ${amount} तक खुद भरना पड़ सकता है`;
  });
  return (OPENING_HI[type] || OPENING_HI.other) + ' ' + parts.join('। ') + '। ' + (CLOSING_HI[type] || CLOSING_HI.other);
}

/**
 * Code-composed script, used only when the model's own script fails its checks
 * twice. Hindi has its own wording; every other language falls back to English
 * so the reader still gets the three numbers rather than nothing.
 */
export function fallbackVerdict(analysis, lang = 'hi-IN') {
  if (languageFor(lang).code === 'hi-IN') return fallbackVerdictHindi(analysis);
  const cash = analysis.clauses.filter((c) => c.bucket === 'every_claim' && c.exposure_inr > 0);
  const top = (cash.length ? cash : analysis.clauses.filter((c) => c.exposure_inr > 0)).slice(0, 3);
  if (!top.length) {
    return 'Nothing in this document puts a large amount of your money at risk. Still, get the terms you rely on confirmed in writing before you sign.';
  }
  const ord = ['First', 'Second', 'Third'];
  const parts = top.map((c, i) => {
    const label = TYPE_LABEL[c.type] || 'condition';
    return `${ord[i]}, ${label}: ${c.trigger ? `${c.trigger}, ` : ''}this can cost you up to ${formatINR(c.exposure_inr)}`;
  });
  return `${parts.join('. ')}. Read these three before you sign.`;
}

const TODO_BY_TYPE = {
  security_deposit: 'Get the refund conditions, the timeline and the deduction list written into the agreement.',
  notice_period: 'Count the notice months against how long you plan to stay, and negotiate it down if you can.',
  lock_in: 'Work out what leaving early would cost before you sign.',
  rent_escalation: 'Fix the escalation percentage and the date it starts in the agreement.',
  maintenance_charge: 'Ask for a written cap on maintenance, or who pays it.',
  entry_rights: 'Ask for notice before entry, in writing.',
  restoration: 'Photograph the property at handover so wear and tear is not charged to you.',
  brokerage: 'Ask who pays the brokerage and get it in the agreement.',
  processing_fee: 'Ask for the fee to be deducted from the disbursal, and compare it with another lender.',
  prepayment_penalty: 'Ask in writing whether paying early is free, and from when.',
  penal_interest: 'Check the rate and ask for it in writing before you sign.',
  late_fee: 'Set up an auto-debit so a late payment cannot trigger this.',
  interest_rate: 'Ask for the effective annual rate, not the flat rate.',
  insurance_bundling: 'Ask whether the bundled policy is optional.',
  bond_or_training_cost: 'Get the amount and the exact trigger written down before you join.',
  non_compete: 'Ask for the duration and the geography to be narrowed, in writing.',
  probation: 'Check the notice period that applies during probation.',
  variable_pay: 'Ask what percentage of variable pay was actually paid last year.',
  clawback: 'Ask exactly which events trigger a clawback and over how long.',
  ip_assignment: 'Ask for prior work and side projects to be carved out.',
  termination: 'Check what notice and payment you get if they end it.',
  arbitration: 'Ask which city the arbitration sits in and who pays for it.',
  co_pay: 'Ask the hospital for the admissible amount before you file, and set aside the co-payment share.',
  room_rent_cap: 'Choose a room category at or under the daily cap before you are admitted.',
  sub_limit: 'Ask the hospital for the package price and compare it with this cap before treatment.',
  deductible: 'Keep bills for the first part of the bill, which you pay before the insurer does.',
  waiting_period: 'Check the policy start date and the waiting period before planning treatment.',
  exclusion: 'Ask the insurer in writing whether your treatment falls under this exclusion.',
  claim_condition: 'Meet this condition on paper: keep the records that prove it was met.',
  pro_rata: 'Stay inside the room-rent cap, because this rule pro-rates the whole bill, not just the room.',
  network_restriction: 'Check the hospital is in the insurer network before a planned admission.',
  premium_or_fee: 'Budget for this charge on top of the premium.',
  penalty: 'Keep every submission receipt so the insurer cannot hold up payment.',
  other: 'Ask the insurer in writing how this clause applies to your claim.',
};

/**
 * Every shortlisted clause gets a card. Where the model's line was rejected,
 * the card is composed from the computed figures instead of being dropped.
 */
export function fillMissingFindings(findings, clauses, allowed) {
  const byId = new Map(findings.map((f) => [f.clause_id, f]));
  return clauses.map((c) => {
    const existing = byId.get(c.id);
    if (existing) return { ...existing, derived: false };
    const why =
      c.exposure_inr > 0
        ? `${c.formula.replace(/^./, (m) => m.toUpperCase())}.`
        : `${c.formula.replace(/^./, (m) => m.toUpperCase())}.`;
    return {
      clause_id: c.id,
      why_it_costs: why,
      what_to_do: TODO_BY_TYPE[c.type] || TODO_BY_TYPE.other,
      derived: true,
    };
  });
}
