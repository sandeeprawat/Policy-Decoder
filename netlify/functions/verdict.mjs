// Stage 4: the language model writes the plain-English reasons and the Hindi
// script. Two calls, so the script always has its own token budget. Output is
// checked: an unknown clause id or an invented number is rejected, retried
// once, then replaced by a code-composed script.

import { chatJSON } from '../../lib/sarvam.mjs';
import { FINDINGS_SCHEMA, SCRIPT_SCHEMA } from '../../lib/schema.mjs';
import {
  findingsMessages,
  scriptMessages,
  allowedNumbers,
  inventedNumbers,
  keepKnownClauses,
  fillMissingFindings,
  fallbackVerdictHindi,
} from '../../lib/verdict.mjs';
import { json, fail, sarvamFailure } from '../../lib/http.mjs';


export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST the analysis to this endpoint.');
  let analysis;
  try {
    analysis = await req.json();
  } catch {
    return fail(400, 'body', 'Expected the analysis as JSON.');
  }
  if (!analysis?.clauses?.length) return fail(400, 'body', 'No clauses in the analysis.');

  const allowed = allowedNumbers(analysis);

  try {
    // Findings.
    let findings = [];
    try {
      const f = await chatJSON({ messages: findingsMessages(analysis), schema: FINDINGS_SCHEMA, name: 'policy_findings' });
      findings = keepKnownClauses(f.data?.findings, analysis, allowed);
    } catch (err) {
      if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') throw err;
    }

    // Every shortlisted clause gets a card, from the model or from code.
    findings = fillMissingFindings(findings, analysis.clauses.slice(0, 8), allowed);

    // Script.
    let verdict = '';
    let note = null;
    try {
      const s = await chatJSON({
        messages: scriptMessages(analysis),
        schema: SCRIPT_SCHEMA,
        name: 'policy_script',
        maxTokens: 900,
        temperature: 0.4,
      });
      verdict = String(s.data?.verdict_hi || '').replace(/\b(\w+)\s+\1\b/gi, '$1').replace(/\s+/g, ' ').trim();
      let bad = inventedNumbers(verdict, allowed);
      if (bad.length) {
        const retry = await chatJSON({
          messages: [
            ...scriptMessages(analysis),
            { role: 'assistant', content: JSON.stringify({ verdict_hi: verdict }) },
            {
              role: 'user',
              content:
                `Your verdict_hi used numbers that are not in allowed_numbers: ${bad.join(', ')}. ` +
                'Rewrite it using only these numbers: ' +
                [...allowed].join(', ') +
                '. Do not calculate anything new. Keep it 60 to 110 words in Devanagari.',
            },
          ],
          schema: SCRIPT_SCHEMA,
          name: 'policy_script',
          maxTokens: 900,
          temperature: 0.3,
        });
        const retryText = String(retry.data?.verdict_hi || '').trim();
        const retryBad = inventedNumbers(retryText, allowed);
        if (retryText && retryBad.length === 0) {
          verdict = retryText;
        } else {
          note = `The model's spoken script used figures that are not in the document (${bad.join(', ')}), so the verdict was composed from the computed figures instead.`;
          verdict = '';
        }
      }
    } catch (err) {
      if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') throw err;
      note = `The spoken script could not be generated (${err?.message || 'model error'}), so the verdict was composed from the computed figures instead.`;
    }

    if (!verdict) {
      return json({ findings, verdict_hi: fallbackVerdictHindi(analysis), source: 'fallback', note });
    }
    return json({ findings, verdict_hi: verdict, source: 'model', note });
  } catch (err) {
    return sarvamFailure(err);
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
