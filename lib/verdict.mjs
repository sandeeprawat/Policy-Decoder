// Prompt construction and the guards around the language model.
// The model writes words. It does not write arithmetic: every rupee amount it
// may use is either printed in the document or computed in code, and an answer
// that invents a number is rejected and replaced.

import { formatINR } from './money.mjs';

const TYPE_LABEL = {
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

const HOUSE_RULES =
  'You explain an Indian insurance policy or loan agreement to the person who bought it. ' +
  'You are given clauses already extracted from the document, with the rupee exposure already computed in code. ' +
  'Rules: never calculate a rupee amount yourself; never state a number that is not in allowed_numbers; ' +
  'never invent a clause; refer to clauses only by their clause_id. ' +
  'If a clause states no percentage or amount, describe what it requires and never supply a limit that is not in its text.';

export function findingsMessages(analysis) {
  const shortlist = analysis.clauses.slice(0, 8);
  const payload = {
    document: {
      kind: analysis.document.type,
      insurer_or_lender: analysis.document.insurer_or_lender,
      product: analysis.document.product_name,
      sum_insured_inr: analysis.document.sum_insured_inr,
      sum_insured_source: analysis.document.sum_insured_source,
    },
    clauses: clausePayload(shortlist),
    total_every_claim_inr: analysis.total_every_claim_inr,
    allowed_numbers: [...allowedNumbers(analysis)],
  };
  return [
    {
      role: 'system',
      content:
        HOUSE_RULES +
        ' For every clause you are given, why_it_costs is at most 40 words of plain English naming what it does to the money, ' +
        'and what_to_do is at most 25 words with one concrete action the policyholder can take before they claim. ' +
        'Return one finding per clause and no duplicates.',
    },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

export function scriptMessages(analysis) {
  const every = analysis.clauses.filter((c) => c.bucket === 'every_claim' && c.exposure_inr > 0).slice(0, 3);
  const focus = every.length ? every : analysis.clauses.filter((c) => c.exposure_inr > 0).slice(0, 3);
  const rejection = analysis.clauses.find((c) => c.bucket === 'rejection_risk' && c.exposure_inr > 0) || null;
  const payload = {
    document: { kind: analysis.document.type, product: analysis.document.product_name },
    sum_insured_inr: analysis.document.sum_insured_inr,
    clauses: clausePayload(focus.length ? focus : analysis.clauses.slice(0, 3)),
    also_mention: rejection ? clausePayload([rejection])[0] : null,
    allowed_numbers: [...allowedNumbers(analysis)],
  };
  return [
    {
      role: 'system',
      content:
        HOUSE_RULES +
        ' Write verdict_hi: a spoken Hindi script in Devanagari for a text-to-speech voice, 60 to 110 words. ' +
        'Second person, calm and conversational, as if explaining to the policyholder on a phone call. ' +
        'Open with the situation itself. Never greet, never say a policy number has been verified or checked, and never claim to have ' +
        'looked anything up: you only know these clauses. ' +
        'Name the clauses in the order given, largest amount first, by their subject in Hindi (for example आईसीयू खर्च की सीमा). ' +
        'Never read a clause number aloud: no digits with dots, no "क्लॉज़ 4.1". ' +
        'Copy every amount exactly as exposure_display writes it, including the Indian grouping: never reformat or rescale it. ' +
        'State each amount once, as a single figure. Do not narrate the arithmetic, do not break an amount into parts, and do not ' +
        'restate a cap in words before the total. ' +
        'Describe each exposure_display amount as money the policyholder ' +
        'may have to pay out of their own pocket. Never describe that amount as a benefit, a limit or a sum insured. ' +
        'If also_mention is present, add one sentence after the three saying that this separate condition can reject a claim ' +
        'outright, with its trigger in Hindi. Close with one sentence on what to check before claiming. ' +
        'Write clause names in Hindi, not English. ' +
        'No markdown, no bullet characters, no emoji, no English sentences.',
    },
    { role: 'user', content: JSON.stringify(payload) },
  ];
}

export function contradictionMessages(analysis) {
  const payload = {
    document: { kind: analysis.document.type, product: analysis.document.product_name },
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
  return [
    {
      role: 'system',
      content:
        'You audit an insurance policy for internal contradictions. Report a conflict only when two clauses regulate the SAME thing ' +
        'and disagree: the same limit given two different values, two different waiting periods for the same condition, the same charge ' +
        'described two ways. Two clauses that set different limits on different things are not a contradiction, and neither is a clause ' +
        'that adds a condition to another. Do not report a clause against itself, do not invent clause ids, and when in doubt report ' +
        'nothing: an empty list is the normal answer for a clean document. issue is at most 35 words naming both values.',
    },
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
export function fallbackVerdictHindi(analysis) {
  const top = analysis.clauses.filter((c) => c.exposure_inr > 0).slice(0, 3);
  if (!top.length) {
    return (
      'इस दस्तावेज़ में पैसे की दृष्टि से कोई बड़ी शर्त नहीं मिली। ' +
      'फिर भी दावा करने से पहले एक बार बीमा कंपनी से लिखित में पुष्टि कर लें।'
    );
  }
  const ord = ['पहली', 'दूसरी', 'तीसरी'];
  const parts = top.map((c, i) => {
    const label = TYPE_LABEL_HI[c.type] || 'शर्त';
    const amount = formatINR(c.exposure_inr);
    const trigger = c.trigger ? `${c.trigger}, ` : '';
    return `${ord[i]} शर्त, ${label}${c.number ? ' ' + c.number : ''}: ${trigger}इससे आपको ${amount} तक खुद भरना पड़ सकता है`;
  });
  return (
    'आपकी पॉलिसी में तीन शर्तें आपकी जेब पर सबसे भारी पड़ती हैं। ' +
    parts.join('। ') +
    '। इसलिए दावा करने से पहले इन शर्तों को अस्पताल और बीमा कंपनी से लिखित में पूछ लें।'
  );
}

const TODO_BY_TYPE = {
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
