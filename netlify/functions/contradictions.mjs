// Stage 5: the second pass. The model compares the clauses against each other
// and reports conflicts only; every id it names must exist and must not be the
// same clause twice.

import { chatJSON } from '../../lib/sarvam.mjs';
import { CONTRADICTION_SCHEMA } from '../../lib/schema.mjs';
import { contradictionMessages, keepKnownContradictions, repairsContradiction } from '../../lib/verdict.mjs';
import { canModelCall, recordModelCall } from '../../lib/budget.mjs';
import { json, fail, sarvamFailure, visitorId } from '../../lib/http.mjs';


export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST the analysis to this endpoint.');
  let analysis;
  try {
    analysis = await req.json();
  } catch {
    return fail(400, 'body', 'Expected the analysis as JSON.');
  }
  if (!analysis?.clauses?.length) return fail(400, 'body', 'No clauses in the analysis.');

  const visitor = visitorId(req);
  const gate = await canModelCall(visitor);
  if (!gate.ok) return fail(429, gate.reason, gate.message);
  await recordModelCall(visitor);

  try {
    const { data } = await chatJSON({
      messages: contradictionMessages(analysis),
      schema: CONTRADICTION_SCHEMA,
      name: 'policy_contradictions',
      maxTokens: 1200,
      temperature: 0.1,
    });
    // The repairs clash is decided in code: the model missed it on a real deed
    // twice, once reporting nothing and once reporting an unrelated rent pair,
    // and a tenant's most expensive ambiguity cannot depend on that.
    const found = keepKnownContradictions(data?.contradictions, analysis);
    const fixed = repairsContradiction(analysis);
    if (fixed && !found.some((c) => [c.clause_a_id, c.clause_b_id].sort().join() === [fixed.clause_a_id, fixed.clause_b_id].sort().join())) {
      found.unshift(fixed);
    }
    const contradictions = found.map((c) => {
      const a = analysis.clauses.find((x) => x.id === c.clause_a_id);
      const b = analysis.clauses.find((x) => x.id === c.clause_b_id);
      return {
        ...c,
        page_a: a?.page ?? null,
        page_b: b?.page ?? null,
        title_a: a?.title ?? null,
        title_b: b?.title ?? null,
        exposure_inr: Math.max(a?.exposure_inr || 0, b?.exposure_inr || 0) || null,
      };
    });
    return json({ contradictions });
  } catch (err) {
    if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') return sarvamFailure(err);
    return json({ contradictions: [], note: `Contradiction pass unavailable: ${err?.message || 'error'}` });
  }
};

// Classic Netlify function entry point. Zip-deployed functions use the
// (event, context) signature, so the web-standard handler above is wrapped.
function toRequest(event) {
  const qs = event.rawQuery ? `?${event.rawQuery}` : '';
  const headers = new Headers();
  for (const [k, v] of Object.entries(event.headers || {})) headers.set(k, v);
  const init = { method: event.httpMethod, headers };
  if (event.body && !['GET', 'HEAD'].includes(event.httpMethod)) {
    init.body = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : Buffer.from(event.body);
  }
  return new Request(`https://policy-decoder.local${event.path || '/'}${qs}`, init);
}

export async function handler(event) {
  const res = await run(toRequest(event));
  const buf = Buffer.from(await res.arrayBuffer());
  const headers = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { statusCode: res.status, headers, body: buf.toString('base64'), isBase64Encoded: true };
}
