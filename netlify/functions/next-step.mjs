// Cowork: the "what to do next" note.
//
// The findings already say what each clause costs, and the verdict says it out
// loud. What a reader wants after that is the next move: what to ask for, what
// to refuse, what to check before signing. That is a small multi-step piece of
// work with a document in hand, so it runs on a Sarvam Cowork agent rather than
// another chat completion: the agent is created and deployed once by
// scripts/cowork-agent.mjs, and each document then gets one turn in a fresh
// session, with the clauses and the code-computed figures as its only material.
//
// The note is a nice-to-have. Any failure, a slow turn, or a missing agent id
// returns an empty body and the page shows no card, so the path that exists
// today is untouched when Cowork is unavailable.

import { canModelCall, recordModelCall } from '../../lib/budget.mjs';
import { json, fail, visitorId } from '../../lib/http.mjs';

const BASE = process.env.COWORK_BASE || 'https://chat.sarvamclaw.sarvam.ai';
const AGENT = process.env.COWORK_AGENT_ID || '01MAXZNJ7R79ZW4V9BH5MGMB66';
const MAX_CLAUSES = 8;
const TIMEOUT_MS = 25000;

const LANGUAGE_NAME = {
  'en-IN': 'English',
  'hi-IN': 'Hindi',
  'bn-IN': 'Bengali',
  'ta-IN': 'Tamil',
  'te-IN': 'Telugu',
  'mr-IN': 'Marathi',
  'kn-IN': 'Kannada',
  'gu-IN': 'Gujarati',
  'ml-IN': 'Malayalam',
};

function headers(key) {
  return {
    authorization: `Bearer ${key}`,
    'x-panja-origin': 'managed_agents',
    'content-type': 'application/json',
  };
}

// The clauses as the agent sees them: the title, the page, what it costs, and
// the printed text. No clause ids, because a spoken or written answer must
// never carry an internal id.
function prompt(analysis, lang) {
  const clauses = (analysis.clauses || [])
    .slice()
    .sort((a, b) => (b.exposure_inr || 0) - (a.exposure_inr || 0))
    .slice(0, MAX_CLAUSES)
    .map((c) => {
      const cost = c.exposure_inr ? `costs about Rs ${Math.round(c.exposure_inr)}` : 'no rupee figure';
      const text = String(c.text || '').replace(/\s+/g, ' ').slice(0, 320);
      return `- ${c.title} (page ${c.page || '?'}, ${cost}): ${text}`;
    })
    .join('\n');
  const kind = analysis.document?.type_label || 'document';
  return [
    `This is a ${kind}. The reader is the person who has to sign it.`,
    '',
    clauses,
    '',
    `Write the reader's next step in ${LANGUAGE_NAME[lang] || 'English'}: at most three sentences, no headings, no lists, no clause ids, no numbers that are not above.`,
  ].join('\n');
}

function clean(text) {
  const whole = String(text || '')
    .split(/\n+/)
    .filter((line) => !/delivered to you/i.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (whole.length <= 640) return whole;
  // Cut at a sentence end rather than mid-word: a note that stops in the
  // middle of a Devanagari character reads as a bug on the page.
  const cut = whole.slice(0, 640);
  const end = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('\u0964'), cut.lastIndexOf('?'), cut.lastIndexOf('!'));
  return (end > 200 ? cut.slice(0, end + 1) : cut).trim();
}

// The core, so the verdict endpoint can serve it without a thirteenth
// serverless function: the Hobby plan allows twelve.
export async function nextStep({ analysis, lang, req }) {
  const key = process.env.SARVAM_API_KEY;
  // No key or no agent means the feature is off, not that the page is broken.
  if (!key || !AGENT) return json({ note: null, off: true });

  const language = typeof lang === 'string' ? lang : 'en-IN';
  if (!analysis?.clauses?.length) return fail(400, 'body', 'No clauses in the analysis.');

  const visitor = visitorId(req);
  const gate = await canModelCall(visitor);
  if (!gate.ok) return json({ note: null, reason: gate.reason });
  await recordModelCall(visitor);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const session = await fetch(`${BASE}/v1/conversations`, {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify({ agentId: AGENT }),
      signal: ctrl.signal,
    });
    if (!session.ok) return json({ note: null, error: `session ${session.status}` });
    const { id } = await session.json();
    if (!id) return json({ note: null, error: 'no session' });

    const res = await fetch(`${BASE}/v1/responses`, {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify({
        id,
        agentId: AGENT,
        message: { id: `m-${Date.now()}`, role: 'user', parts: [{ type: 'text', text: prompt(analysis, lang) }] },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return json({ note: null, error: `turn ${res.status}` });

    // The reply arrives as a stream of events; the text is in text-delta.
    const raw = await res.text();
    let text = '';
    for (const line of raw.split('\n')) {
      const trimmed = line.trim().replace(/^data:\s*/, '');
      if (!trimmed) continue;
      try {
        const ev = JSON.parse(trimmed);
        if (ev?.type === 'text-delta' && typeof ev.delta === 'string') text += ev.delta;
      } catch {
        // A plain JSON body instead of a stream carries the text itself.
        try {
          const plain = JSON.parse(raw);
          text = plain?.output_text || plain?.text || text;
        } catch {}
      }
    }
    const note = clean(text);
    return json({ note: note || null, by: 'Cowork' });
  } catch (err) {
    return json({ note: null, error: err?.name === 'AbortError' ? 'timeout' : 'failed' });
  } finally {
    clearTimeout(timer);
  }
}

// Netlify entry point: the same core, reading its own request body.
export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST the analysis to this endpoint.');
  let body;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'body', 'Expected the analysis as JSON.');
  }
  return nextStep({ analysis: body?.analysis || body, lang: body?.lang, req });
}
