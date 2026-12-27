// Stage 1: take the uploaded PDF, check it, and start a Document AI Extract job.
// Nothing is charged until the job runs, so every refusal happens before the
// first paid call.

import { PDFDocument } from 'pdf-lib';
import { startExtractJob } from '../../lib/sarvam.mjs';
import { EXTRACT_SCHEMA } from '../../lib/schema.mjs';
import { MAX_PAGES, CREDIT_FLOOR_INR, EXTRACT_INR_PER_PAGE, TAIL_INR, canStartRun, recordRun } from '../../lib/budget.mjs';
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
  let file = form.get('file');
  if (!file || typeof file === 'string') return fail(400, 'upload', 'No file in the request.');

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0) return fail(400, 'upload', 'The file is empty.');
  if (bytes.byteLength > MAX_BYTES) {
    return fail(413, 'too_large', `That file is ${(bytes.byteLength / 1048576).toFixed(1)} MB. The limit is 6 MB.`);
  }

  // Word files go straight to Document AI, which paginates them itself and
  // reports the page count back in usage.pages_processed. There is no converter
  // in this path on purpose: converting would cost a step and lose nothing that
  // Document AI needs.
  const name = String(file.name || 'document.pdf');
  const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isDocx = file.type === docxMime || /\.docx$/i.test(name);
  if (isDocx && !/\.docx$/i.test(name)) {
    // A .docx that arrives without its extension is still a .docx; give the
    // extractor a filename it can trust.
    file = new File([bytes], `${name}.docx`, { type: docxMime });
  }

  let pages;
  if (isDocx) {
    // Pages are only known after the extractor runs, so the allowance is
    // estimated from size: about one page per 20 KB of Word file, never more
    // than the page cap. It is an estimate for the ledger, not a refusal.
    pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(bytes.byteLength / 20000)));
  } else {
    try {
      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      pages = pdf.getPageCount();
    } catch {
      return fail(415, 'not_pdf', 'That reads as neither a PDF nor a Word file. Export it as one of those and try again.');
    }
  }
  if (!pages) return fail(415, 'not_pdf', 'That document has no pages.');
  if (pages > MAX_PAGES) {
    return fail(
      422,
      'too_many_pages',
      `This document has ${pages} pages. A live run here takes up to ${MAX_PAGES}, because Document AI is billed about ` +
        `₹${EXTRACT_INR_PER_PAGE} a page against the credit behind this demo, which stops at ₹${CREDIT_FLOOR_INR}, and the rest of ` +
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
      mime: isDocx ? docxMime : file.type || 'application/pdf',
      schema: EXTRACT_SCHEMA,
      language: 'en-IN',
      mode: 'basic',
    });
    await recordRun({ pages, visitor });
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
