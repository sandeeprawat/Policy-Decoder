// Stage 6: Bulbul v4 Flash speaks the Hindi verdict.

import { speak } from '../../lib/sarvam.mjs';
import { languageFor, isLanguage, DEFAULT_LANGUAGE } from '../../lib/languages.mjs';
import { fail, sarvamFailure } from '../../lib/http.mjs';


export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST the script to this endpoint.');
  let body;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'body', 'Expected JSON with a text field.');
  }
  const lang = isLanguage(body?.lang) ? body.lang : DEFAULT_LANGUAGE;
  const text = String(body?.text || '').trim();
  if (!text) return fail(400, 'text', 'No script to speak.');
  if (text.length > 2400) return fail(400, 'text', 'The script is longer than the 2,400 character speech limit.');

  try {
    const audio = await speak({ text, language: lang, speaker: languageFor(lang).speaker });
    return new Response(new Uint8Array(audio), {
      status: 200,
      headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' },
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
