// Stage 3: pull the Extract result, attach a page anchor to every clause from
// Sarvam's own annotations, and price each clause in code. No language model is
// involved in this stage.

import { getJobResults, textLanguageId } from '../../lib/sarvam.mjs';
import { normalizeResult } from '../../lib/normalize.mjs';
import { json, fail, sarvamFailure } from '../../lib/http.mjs';


export async function run(req) {
  const url = new URL(req.url);
  const jobId = url.searchParams.get('job');
  if (!jobId) return fail(400, 'job', 'Missing job id.');
  const docParam = url.searchParams.get('doc');
  const docTypeOverride = ['health_insurance', 'loan', 'rental_agreement', 'job_offer'].includes(docParam) ? docParam : null;
  const sumParam = Number(url.searchParams.get('sum'));
  const sumInsuredInr = Number.isFinite(sumParam) && sumParam > 0 ? sumParam : null;

  try {
    const raw = await getJobResults(jobId);
    if (!raw || !raw.result) {
      return fail(502, 'empty_result', 'Document AI returned no extracted fields for this document.');
    }
    const analysis = normalizeResult(raw, { sumInsuredInr, docTypeOverride });
    if (!analysis.clauses.length) {
      return fail(
        422,
        'no_clauses',
        'Document AI read the pages but no cost-bearing clause carried a page anchor, so nothing is shown rather than ' +
          'showing something without a source.'
      );
    }
    // What language the document is written in, so the reader is offered their
    // own language first instead of always Hindi. Best effort: a document whose
    // language cannot be read is still a document worth decoding.
    try {
      const sample = analysis.clauses
        .slice(0, 6)
        .map((c) => c.text || c.title || '')
        .join(' ')
        .slice(0, 900);
      if (sample.trim()) {
        const lid = await textLanguageId({ text: sample });
        if (lid.language_code) analysis.document.detected_language = lid.language_code;
        if (lid.script_code) analysis.document.detected_script = lid.script_code;
      }
    } catch (err) {
      analysis.document.detected_language = null;
    }

    return json(analysis);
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
