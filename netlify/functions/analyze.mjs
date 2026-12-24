// Stage 1: take the uploaded PDF, check it, and start a Document AI Extract job.
// Nothing is charged until the job runs, so every refusal happens before the
// first paid call.

import { PDFDocument } from 'pdf-lib';
import { startExtractJob } from '../../lib/sarvam.mjs';
import { EXTRACT_SCHEMA } from '../../lib/schema.mjs';
import { MAX_PAGES, BUDGET_LIMIT_INR, EXTRACT_INR_PER_PAGE, TAIL_INR, canStartRun, recordRun } from '../../lib/budget.mjs';
import { json, fail, visitorId, sarvamFailure } from '../../lib/http.mjs';


const MAX_BYTES = 6 * 1024 * 1024;

export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST a PDF to this endpoint.');

  let form;
  try {
    form = await req.formData();
  } catch {
    return fail(400, 'upload', 'Could not read the upload.');
  }
  const file = form.get('file');
  if (!file || typeof file === 'string') return fail(400, 'upload', 'No file in the request.');

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0) return fail(400, 'upload', 'The file is empty.');
  if (bytes.byteLength > MAX_BYTES) {
    return fail(413, 'too_large', `That file is ${(bytes.byteLength / 1048576).toFixed(1)} MB. The limit is 6 MB.`);
  }

  let pages;
  try {
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    pages = pdf.getPageCount();
  } catch {
    return fail(415, 'not_pdf', 'That does not read as a PDF. Export the policy as a PDF and try again.');
  }
  if (!pages) return fail(415, 'not_pdf', 'The PDF has no pages.');
  if (pages > MAX_PAGES) {
    return fail(
      422,
      'too_many_pages',
      `This document has ${pages} pages. A live run here takes up to ${MAX_PAGES}, because Document AI is billed about ` +
        `₹${EXTRACT_INR_PER_PAGE} a page against this deployment's ₹${BUDGET_LIMIT_INR} credit allowance, and the rest of ` +
        `a run costs about ₹${TAIL_INR}. Send just the pages that matter, or run the worked sample, which is free.`
    );
  }

  const visitor = visitorId(req);
  const gate = await canStartRun({ pages, visitor });
  if (!gate.ok) {
    return fail(gate.reason === 'cooldown' ? 429 : 402, gate.reason, gate.message, { estimate_inr: gate.estimate_inr });
  }

  try {
    const job = await startExtractJob({
      bytes,
      filename: file.name || 'document.pdf',
      mime: file.type || 'application/pdf',
      schema: EXTRACT_SCHEMA,
      language: 'en-IN',
      mode: 'basic',
    });
    await recordRun({ estimateInr: gate.estimate_inr, visitor });
    return json({ job_id: job.job_id, pages, estimate_inr: gate.estimate_inr });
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
