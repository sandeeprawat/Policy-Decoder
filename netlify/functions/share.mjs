// Stage 8: turn one finished analysis into a link.
//
// The person who needs to read a rental agreement is often not the person who
// uploaded it: a parent, a spouse, a friend who knows the law. Without this the
// only way to pass it on is a screenshot of a screenful, which loses the page
// anchors and the audio.
//
// The stored copy is what the browser already computed, so opening the link
// costs nothing: no Document AI, no chat, no speech. Only the audio travels with
// it, because the verdict was already spoken once and re-speaking it would be a
// paid call for something that has not changed.

import { json, fail, visitorId } from '../../lib/http.mjs';
import { canShare, recordShare } from '../../lib/budget.mjs';
import { saveShare, newShareId, readShare, readShareAudio, isShareId, MAX_PAYLOAD_BYTES, MAX_AUDIO_BYTES } from '../../lib/share-store.mjs';

export async function run(req) {
  const url = new URL(req.url);

  // Reading a shared analysis: no auth beyond holding the id, no paid call, and
  // nothing about the visitor is recorded.
  if (req.method === 'GET' || req.method === 'HEAD') {
    const id = url.searchParams.get('id') || '';
    if (!isShareId(id)) return fail(400, 'id', 'That is not a share id.');

    if (url.searchParams.get('audio')) {
      const audio = await readShareAudio(id);
      if (!audio) return fail(404, 'audio', 'There is no recording with that share.');
      return new Response(new Uint8Array(audio), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=31536000, immutable' },
      });
    }

    const payload = await readShare(id);
    if (!payload) return fail(404, 'not_found', 'That share link is not here. It may have been mistyped or removed.');
    return json(payload);
  }

  if (req.method !== 'POST') return fail(405, 'method', 'POST the analysis to this endpoint.');

  let body;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'body', 'Expected JSON.');
  }

  const analysis = body?.analysis;
  if (!analysis?.clauses?.length) return fail(400, 'body', 'No analysis to share.');

  // The shared copy is read back by anyone with the link, so it carries only
  // what the page already shows: the analysis, the findings, the script and the
  // contradictions. No upload, no visitor key, nothing about who ran it.
  const payload = {
    shared_at: new Date().toISOString(),
    analysis,
    findings: Array.isArray(body.findings) ? body.findings.slice(0, 20) : [],
    verdict_hi: typeof body.verdict_hi === 'string' ? body.verdict_hi.slice(0, 4000) : '',
    verdict_source: body.verdict_source === 'model' ? 'model' : 'fallback',
    verdict_note: typeof body.verdict_note === 'string' ? body.verdict_note.slice(0, 400) : null,
    contradictions: Array.isArray(body.contradictions) ? body.contradictions.slice(0, 12) : [],
    lang: typeof body.lang === 'string' ? body.lang.slice(0, 10) : 'hi-IN',
  };

  let audio = null;
  if (typeof body.audio_base64 === 'string' && body.audio_base64) {
    try {
      audio = Buffer.from(body.audio_base64, 'base64');
    } catch {
      audio = null;
    }
    if (audio && audio.length > MAX_AUDIO_BYTES) return fail(413, 'audio_too_large', 'That recording is too large to share.');
  }

  payload.has_audio = Boolean(audio && audio.length);

  if (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES) {
    return fail(413, 'too_large', 'This analysis is too large to share as a link.');
  }

  const visitor = visitorId(req);
  const gate = await canShare(visitor);
  if (!gate.ok) return fail(429, gate.reason, gate.message);

  const id = newShareId();
  try {
    const saved = await saveShare({ id, payload, audio });
    if (!saved) return fail(503, 'no_store', 'Sharing is not configured on this deployment. The analysis on screen still works.');
    await recordShare(visitor);
    return json({ id, has_audio: Boolean(audio && audio.length) });
  } catch (err) {
    if (err?.code === 'too_large') return fail(413, 'too_large', 'This analysis is too large to share as a link.');
    if (err?.code === 'audio_too_large') return fail(413, 'audio_too_large', 'That recording is too large to share.');
    return fail(502, 'share', 'The share link could not be stored. The analysis on screen still works.');
  }
}

// Classic Netlify entry point.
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
