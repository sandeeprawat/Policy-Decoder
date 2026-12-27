// Stage 1: take the uploaded PDF, check it, and start a Document AI Extract job.
// Nothing is charged until the job runs, so every refusal happens before the
// first paid call.

import { PDFDocument } from 'pdf-lib';
import zlib from 'node:zlib';
import { startExtractJob } from '../../lib/sarvam.mjs';
import { EXTRACT_SCHEMA } from '../../lib/schema.mjs';
import { MAX_PAGES, CREDIT_FLOOR_INR, EXTRACT_INR_PER_PAGE, TAIL_INR, canStartRun, recordRun } from '../../lib/budget.mjs';
import { json, fail, visitorId, sarvamFailure } from '../../lib/http.mjs';


const MAX_BYTES = 6 * 1024 * 1024;


/**
 * The page count Word itself wrote into the file.
 *
 * The page cap exists because Document AI is billed per page, and a Word file
 * used to get an estimate from its size: an 18 KB deed looked like one page while
 * Document AI processed five, and a large Word file could have walked past the
 * cap entirely. docProps/app.xml carries <Pages>, so the number is read from the
 * file instead of guessed at. Anything unreadable falls back to a conservative
 * size estimate.
 */
function docxPageCount(bytes) {
  try {
    const buf = Buffer.from(bytes);
    // The central directory is the only place the sizes are guaranteed to be
    // written: a Word file streamed out with a data descriptor leaves the local
    // header's sizes at zero, which is why the first version of this read null.
    let eocd = -1;
    for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i -= 1) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return null;
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < count && p + 46 <= buf.length; n += 1) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return null;
      const method = buf.readUInt16LE(p + 10);
      const compSize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const localOff = buf.readUInt32LE(p + 42);
      const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      if (name === 'docProps/app.xml') {
        const lNameLen = buf.readUInt16LE(localOff + 26);
        const lExtraLen = buf.readUInt16LE(localOff + 28);
        const dataStart = localOff + 30 + lNameLen + lExtraLen;
        const data = buf.subarray(dataStart, dataStart + compSize);
        const xml = method === 0 ? data.toString('utf8') : zlib.inflateRawSync(data).toString('utf8');
        const m = xml.match(/<Pages>(\d+)<\/Pages>/);
        return m ? Number(m[1]) : null;
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
    return null;
  } catch {
    return null;
  }
}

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
    // The page count Word wrote into the file, so the cap and the ledger see the
    // real size. A file that does not carry one falls back to a conservative
    // size estimate rather than to a flattering one.
    pages = docxPageCount(bytes) ?? Math.max(1, Math.ceil(bytes.byteLength / 8000));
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
