// Stage 3: pull the Extract result, attach a page anchor to every clause from
// Sarvam's own annotations, and price each clause in code. No language model is
// involved in this stage.

import { getJobResults, textLanguageId, decide } from '../../lib/sarvam.mjs';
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
    let analysis = normalizeResult(raw, { sumInsuredInr, docTypeOverride });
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

    // A real decision, made by the decision model rather than by parsing a chat
    // reply: which kind of document this is. It only overrides the extractor when
    // it is confident, and the keyword classifier stays underneath as the floor.
    if (!docTypeOverride && analysis.document.type !== 'other') {
      try {
        const state = [
          `Clauses: ${analysis.clauses
            .slice(0, 10)
            .map((c) => c.title)
            .join('; ')}`,
          `Text: ${analysis.clauses
            .slice(0, 4)
            .map((c) => (c.text || '').slice(0, 220))
            .join(' ')}`,
        ].join('\n');
        const out = await decide({
          state,
          questions: {
            doc_type: {
              type: 'choice',
              instructions: 'Which kind of document is this?',
              criteria: {
                rental_agreement: 'A rent or lease agreement between a landlord and a tenant',
                loan: 'A loan agreement or promissory note for borrowed money',
                health_insurance: 'A health insurance policy wording or schedule',
                job_offer: 'An employment offer letter or appointment letter',
              },
            },
          },
        });
        const answer = out?.answers?.doc_type;
        const confident = answer && Number(answer.confidence) >= 0.75;
        if (confident && answer.choice && answer.choice !== analysis.document.type) {
          const again = normalizeResult(raw, { sumInsuredInr, docTypeOverride: answer.choice });
          again.document.type_source = 'prism';
          again.document.type_confidence = Number(answer.confidence.toFixed(3));
          again.document.type_from = analysis.document.type;
          analysis = again;
        } else if (confident && answer.choice === analysis.document.type) {
          analysis.document.type_source = 'prism';
          analysis.document.type_confidence = Number(answer.confidence.toFixed(3));
        }
      } catch {
        /* the keyword classifier already decided; a Prism failure changes nothing */
      }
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
