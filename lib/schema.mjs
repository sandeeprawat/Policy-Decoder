// The extraction schema sent to Document AI (Sarvam Vision) and the schemas
// that constrain the language model. The Document AI schema supports only
// type/properties/items/description/enum, so required fields are enforced in
// code instead. The chat schema is OpenAI-style and can use required +
// additionalProperties.

export const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    document_type: {
      type: 'string',
      enum: ['health_insurance', 'loan', 'rental_agreement', 'job_offer', 'other'],
      description: 'The kind of financial document this is.',
    },
    insurer_or_lender: { type: 'string', description: 'Insurance company or lender named in the document.' },
    product_name: { type: 'string', description: 'Product or plan name.' },
    sum_insured_inr: {
      type: 'number',
      description: 'Sum insured or sanctioned amount in rupees, if the document states it.',
    },
    monthly_rent_inr: { type: 'number', description: 'Monthly rent in rupees, for a rental agreement.' },
    monthly_salary_inr: { type: 'number', description: 'Monthly gross salary or CTC divided by twelve, for a job offer.' },
    principal_inr: { type: 'number', description: 'Loan amount in rupees, for a loan agreement.' },
    tenure_months: { type: 'number', description: 'Term of the agreement, loan or lock-in in months, if stated.' },
    clauses: {
      type: 'array',
      description:
        'Every clause that can cost the reader money or oblige them: for an insurance policy co-payment, sub-limit, ' +
        'room rent cap, waiting period, exclusion; for a loan processing fee, prepayment penalty, penal interest, ' +
        'bundled insurance; for a rental agreement security deposit, notice period, lock-in, rent escalation, ' +
        'maintenance, entry rights; for a job offer bond or training cost, non-compete, notice period, probation, ' +
        'variable pay, clawback, IP assignment. One row per clause.',
      items: {
        type: 'object',
        properties: {
          clause_number: { type: 'string', description: 'Clause number as printed, e.g. 4.1.ii or Note 2.' },
          title: { type: 'string', description: 'Short title of the clause.' },
          type: {
            type: 'string',
            enum: [
              'waiting_period',
              'sub_limit',
              'room_rent_cap',
              'co_pay',
              'deductible',
              'exclusion',
              'pro_rata',
              'claim_condition',
              'network_restriction',
              'premium_or_fee',
              'security_deposit',
              'notice_period',
              'lock_in',
              'rent_escalation',
              'maintenance_charge',
              'entry_rights',
              'restoration',
              'brokerage',
              'sublet',
              'processing_fee',
              'prepayment_penalty',
              'penal_interest',
              'late_fee',
              'interest_rate',
              'insurance_bundling',
              'ltv_cap',
              'collateral',
              'bond_or_training_cost',
              'non_compete',
              'probation',
              'variable_pay',
              'clawback',
              'ip_assignment',
              'termination',
              'relocation',
              'overtime',
              'arbitration',
              'penalty',
              'other',
            ],
          },
          verbatim_text: { type: 'string', description: 'The exact words of the clause, copied from the page.' },
          percent: { type: 'number', description: 'Percentage stated in the clause, if any.' },
          amount_inr: { type: 'number', description: 'Rupee amount, cap or fee stated in the clause, if any.' },
          duration_months: { type: 'number', description: 'Waiting period in months, if stated.' },
          duration_days: { type: 'number', description: 'Duration in days, if stated.' },
          applies_to: { type: 'string', description: 'What the clause applies to, e.g. room rent, ICU, cataract.' },
        },
      },
    },
  },
};

// Findings pass: one plain-English line per clause. Every field is required,
// so the model cannot answer with prose or drop the parts the app renders.
export const FINDINGS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['clause_id', 'why_it_costs', 'what_to_do'],
        properties: {
          clause_id: { type: 'string', description: 'The clause_id exactly as supplied in the input.' },
          why_it_costs: { type: 'string', description: 'Plain English, at most 40 words, what this clause does to the money.' },
          what_to_do: { type: 'string', description: 'One concrete action, at most 25 words.' },
        },
      },
    },
  },
};

// Script pass: the spoken Hindi verdict on its own, so a long findings answer
// can never squeeze it out of the token budget.
export const SCRIPT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict_hi'],
  properties: {
    verdict_hi: {
      type: 'string',
      minLength: 180,
      description: 'Spoken script in the requested language and script, 60 to 110 words, naming the three costliest clauses with their rupee amounts.',
    },
  },
};

export const CONTRADICTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['contradictions'],
  properties: {
    contradictions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['clause_a_id', 'clause_b_id', 'issue', 'consequence'],
        properties: {
          clause_a_id: { type: 'string' },
          clause_b_id: { type: 'string' },
          issue: { type: 'string', description: 'At most 35 words, naming the two different numbers or conditions.' },
          consequence: {
            type: 'string',
            description:
              'At most 30 words on what this costs the reader or leaves them exposed to, in plain words. No advice.',
          },
        },
      },
    },
  },
};

// The spoken follow-up. The answer must be built from the clauses supplied and
// must name the ones it used, so the page can cite them and a reviewer can see
// where every sentence came from.
export const ANSWER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'clause_ids', 'in_document'],
  properties: {
    answer: {
      type: 'string',
      description: 'A spoken answer in the requested language, at most 90 words, using only the clauses supplied.',
    },
    clause_ids: {
      type: 'array',
      items: { type: 'string' },
      description: 'The clause_id values the answer is based on, exactly as supplied. Empty only if the document does not answer the question.',
    },
    in_document: {
      type: 'boolean',
      description: 'False when the supplied clauses do not answer the question, in which case answer says so plainly.',
    },
  },
};
