// Creates and deploys the Cowork agent behind the "what to do next" note.
//
//   SARVAM_API_KEY=... node scripts/cowork-agent.mjs
//
// Cowork agents are the managed agents API: POST /v2/agents, save a version,
// deploy it, then every document gets one turn in a fresh session through
// /v1/conversations and /v1/responses. The id it prints goes into
// COWORK_AGENT_ID on the deployment.

const KEY = process.env.SARVAM_API_KEY;
if (!KEY) throw new Error('SARVAM_API_KEY is not set');
const BASE = process.env.COWORK_BASE || 'https://chat.sarvamclaw.sarvam.ai';
const H = {
  authorization: `Bearer ${KEY}`,
  'x-panja-origin': 'managed_agents',
  'content-type': 'application/json',
};

const INSTRUCTIONS = [
  'You are a careful contract reader, writing to the person who has to sign.',
  'You are given the clauses of one document and the rupee figures that were computed from them in code.',
  "In at most three sentences, in the language of the clause text you are given, say what the reader should do next: what to check, ask for, or refuse.",
  'Use only the clauses and figures you are given, never invent a number, and never mention clause ids.',
].join(' ');

const res = await fetch(`${BASE}/v2/agents`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({ name: 'fineprint-next-step', instructions: INSTRUCTIONS }),
});
if (!res.ok) throw new Error(`create ${res.status} ${await res.text()}`);
const agent = await res.json();
console.log('agent', agent.id);

const version = await fetch(`${BASE}/v2/agents/${agent.id}/versions`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({ note: 'First version' }),
});
if (!version.ok) throw new Error(`version ${version.status} ${await version.text()}`);
console.log('version', (await version.json()).version);

const deployed = await fetch(`${BASE}/v2/agents/${agent.id}/deploy`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({ version: 1 }),
});
if (!deployed.ok) throw new Error(`deploy ${deployed.status} ${await deployed.text()}`);
console.log('deployed. Set COWORK_AGENT_ID to', agent.id);
