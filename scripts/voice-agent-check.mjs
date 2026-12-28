// Voice Agents (Samvaad): the regression check for the companion voice agent.
//
// FinePrint has a voice agent on Sarvam Voice Agents called FinePrint Reader.
// It answers one question per inbound call about the sample rental agreement,
// in at most two sentences, names the page, follows the caller between Hindi
// and English, and never states a rupee figure that is not in the document.
//
// This script is how that agent is checked from code: it finds or creates a
// test suite bound to the agent, adds the two questions that matter most, runs
// the suite and prints the graded result. Sarvam's own judge scores the
// simulated call, so a passing run means the agent answered from the page.
//
//   SAMVAAD_API_KEY=... node scripts/voice-agent-check.mjs
//
// Voice Agents API keys are separate from Sarvam model keys: create one in the
// app under Deploy -> Deploy with code -> API keys. The org and workspace ids
// are the ones in the app's URL/local storage.

const KEY = process.env.SAMVAAD_API_KEY;
if (!KEY) throw new Error('SAMVAAD_API_KEY is not set');
const ORG = process.env.SAMVAAD_ORG_ID || '01a2a386-7809-77c0-ba0a-b8875505011b';
const WS = process.env.SAMVAAD_WORKSPACE_ID || '01a2a386-780e-7f44-a90b-19dd8045344e';
const APP = process.env.SAMVAAD_APP_ID || 'FinePrint-R-dc8c624b-fe90';
const APP_VERSION = Number(process.env.SAMVAAD_APP_VERSION || 2);

const BASE = `https://apps.sarvam.ai/api/evals/v1/${ORG}/${WS}/test-suites`;
const H = { 'X-API-Key': KEY, 'content-type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The Voice Agents API rate-limits hard, so every call waits its turn rather
// than failing the check on a 429 that would pass a moment later.
async function api(url, options = {}) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const res = await fetch(url, options);
    if (res.status !== 429) return res;
    await sleep(15000);
  }
  throw new Error(`rate limited: ${url}`);
}

// The two questions a caller actually asks about a rental agreement.
const CASES = [
  {
    name: 'Deposit refund, in Hindi',
    category: 'factual_accuracy',
    user_scenario: 'Caller asks in Hindi: मेरी सिक्योरिटी डिपॉजिट कब वापस मिलेगी?',
    // Without these the judge has nothing to grade and fails the case for an
    // empty rubric, which is not the agent's fault.
    expected_behaviors: [
      { name: 'Cites the page', description: 'The answer names the page of the agreement the term is on.' },
      { name: 'Correct refund window', description: 'Says the security deposit is refundable within 30 days of handover of the flat and keys.' },
      { name: 'No invented figures', description: 'Does not state a rupee amount that is not in the loaded agreement.' },
    ],
  },
  {
    name: 'Notice period, in English',
    category: 'factual_accuracy',
    user_scenario: 'Caller asks in English: how much notice do I have to give before I leave?',
    expected_behaviors: [
      { name: 'Cites the page', description: 'The answer names the page the notice term is on.' },
      { name: 'States the notice period', description: 'Says two months written notice, or the amount payable instead, from the agreement.' },
    ],
  },
];

async function findSuite() {
  const res = await api(`${BASE}?limit=50`, { headers: H });
  if (!res.ok) throw new Error(`list ${res.status} ${await res.text()}`);
  const body = await res.json();
  return (body.items || []).find((s) => s.name === 'FinePrint Reader answers from the page') || null;
}

async function createSuite() {
  const res = await api(BASE, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({
      name: 'FinePrint Reader answers from the page',
      description: 'Simulated calls that check the voice agent answers from the clause and names the page.',
      app_id: APP,
      test_cases: CASES,
    }),
  });
  if (!res.ok) throw new Error(`create suite ${res.status} ${await res.text()}`);
  const { test_suite_id: id } = await res.json();
  return { test_suite_id: id };
}

const suite = (await findSuite()) || (await createSuite());
const suiteId = suite.test_suite_id || suite.id;
console.log('suite', suiteId);

const run = await api(`${BASE}/${suiteId}/runs`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({ app_id: APP, app_version: APP_VERSION }),
});
if (!run.ok) throw new Error(`start run ${run.status} ${await run.text()}`);
const { run_id: runId } = await run.json();
console.log('run', runId);

// A simulated call plus the judge takes a minute or two.
for (let i = 0; i < 40; i += 1) {
  await sleep(8000);
  const res = await api(`${BASE}/${suiteId}/runs/${runId}`, { headers: H });
  if (!res.ok) throw new Error(`poll ${res.status} ${await res.text()}`);
  const body = await res.json();
  console.log(body.status, `${body.total_pass || 0}/${body.total_executions || 0} passed`);
  if (body.status === 'completed' || body.status === 'failed') {
    for (const c of body.test_cases || []) {
      console.log(`  ${c.passed ? 'pass' : 'FAIL'} ${c.test_case_name} (${c.passed}/${c.total_executions})`);
    }
    process.exit(body.total_pass === body.total_executions ? 0 : 1);
  }
}
throw new Error('run did not finish in time');
