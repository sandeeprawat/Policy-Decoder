// Stage 2: poll the Document AI job. The browser polls this, so no single
// request has to stay open while Sarvam reads the document.

import { getJobStatus } from '../../lib/sarvam.mjs';
import { json, fail, sarvamFailure } from '../../lib/http.mjs';


export async function run(req) {
  const jobId = new URL(req.url).searchParams.get('job');
  if (!jobId) return fail(400, 'job', 'Missing job id.');
  try {
    const s = await getJobStatus(jobId);
    return json({
      status: s?.status || 'unknown',
      pages_processed: s?.usage?.pages_processed ?? null,
      done: ['completed', 'partially_completed', 'failed', 'rejected'].includes(s?.status),
    });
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
