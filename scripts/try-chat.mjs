// One-off probe: chat latency + structured output quality, then TTS.
import fs from 'node:fs';

const KEY = fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/SARVAM_API_KEY=(.+)/)[1].trim();
const raw = JSON.parse(fs.readFileSync(new URL('../fixtures/raw/test_p6_results.json', import.meta.url), 'utf8'));
const clauses = (raw.result.clauses || []).map((c, i) => ({
  clause_id: `c${i + 1}`,
  title: c.title,
  type: c.type,
  text: (c.verbatim_text || '').slice(0, 320),
  percent: c.percent,
  amount_inr: c.amount_inr,
}));

const allowed = [];
for (const c of clauses) {
  if (c.percent) allowed.push(`${c.percent}%`);
  if (c.amount_inr) allowed.push(`₹${c.amount_inr}`);
}
const ctx = {
  document: 'Arogya Sanjeevani health insurance policy (IRDAI standard wording)',
  sum_insured_inr: 500000,
  clauses,
  computed: [
    { clause_id: 'c1', exposure_inr: 24000, formula: 'room cap ₹5,000/day vs ₹8,000/day room on a 4-day stay with associated expenses = you pay ₹24,000 of a ₹1,12,000 bill' },
    { clause_id: 'c2', exposure_inr: 40000, formula: 'ICU cap ₹10,000/day vs ₹18,000/day on 2 ICU days = you pay ₹16,000; 5% of ₹5,00,000 = ₹25,000' },
  ],
  allowed_numbers: allowed,
};

const schema = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          clause_id: { type: 'string' },
          why_it_costs: { type: 'string' },
          what_to_do: { type: 'string' },
        },
      },
    },
    verdict_hi: { type: 'string' },
  },
};

const body = {
  model: 'sarvam-105b',
  messages: [
    {
      role: 'system',
      content:
        'You are an insurance policy analyst writing for an Indian policyholder who is not a lawyer. ' +
        'You are given clauses already extracted from a policy, with rupee exposures already computed in code. ' +
        'Never compute a new rupee figure and never state a number that is not in the input. ' +
        'why_it_costs: at most 40 words, plain English, say what the clause does to the money. ' +
        'what_to_do: at most 25 words, one concrete action. ' +
        'verdict_hi: a spoken Hindi script in Devanagari, 60 to 110 words, second person, conversational, ' +
        'naming the three costliest clauses with their rupee amounts exactly as given, ending with one instruction. ' +
        'No markdown, no bullet characters, no English words except numbers.',
    },
    { role: 'user', content: JSON.stringify(ctx) },
  ],
  temperature: 0.3,
  max_tokens: 2000,
  response_format: { type: 'json_schema', json_schema: { name: 'policy_verdict', strict: true, schema } },
};

const t0 = Date.now();
const res = await fetch('https://api.sarvam.ai/v2/chat/completions', {
  method: 'POST',
  headers: { 'api-subscription-key': KEY, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const ms = Date.now() - t0;
const text = await res.text();
console.log('status', res.status, 'ms', ms);
let j;
try { j = JSON.parse(text); } catch { console.log(text.slice(0, 800)); process.exit(1); }
if (j.error) { console.log(JSON.stringify(j).slice(0, 800)); process.exit(1); }
const content = j.choices?.[0]?.message?.content ?? '';
console.log('usage', JSON.stringify(j.usage));
console.log('reasoning chars', (j.choices?.[0]?.message?.reasoning_content || '').length);
console.log('CONTENT:\n', content);
fs.writeFileSync(new URL('../fixtures/raw/test_chat.json', import.meta.url), JSON.stringify(j, null, 1));

let verdict = '';
try { verdict = JSON.parse(content).verdict_hi || ''; } catch {}
if (verdict) {
  const t1 = Date.now();
  const tts = await fetch('https://api.sarvam.ai/text-to-speech', {
    method: 'POST',
    headers: { 'api-subscription-key': KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      text: verdict.slice(0, 2400),
      language_code: 'hi-IN',
      speaker: 'ritu_hi_insurance',
      model: 'bulbul:v4-flash',
      output_audio_codec: 'mp3',
      speech_sample_rate: 22050,
      enable_preprocessing: true,
      pace: 0.98,
    }),
  });
  const tj = await tts.json();
  console.log('tts status', tts.status, 'ms', Date.now() - t1, 'audios', (tj.audios || []).length, 'err', tj.error || '');
  if (tj.audios?.[0]) {
    const buf = Buffer.from(tj.audios[0], 'base64');
    fs.writeFileSync(new URL('../fixtures/raw/test_verdict.mp3', import.meta.url), buf);
    console.log('mp3 bytes', buf.length, 'verdict chars', verdict.length);
  }
}
