// Thin client for the Sarvam APIs FinePrint uses.
// Document AI (Sarvam Vision) for the page-level structure, Sarvam 105B for
// clause reasoning, Bulbul v4 Flash for the spoken verdict.

const BASE = 'https://api.sarvam.ai';

export class SarvamError extends Error {
  constructor(message, { status, code, body } = {}) {
    super(message);
    this.name = 'SarvamError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

function apiKey() {
  const key = process.env.SARVAM_API_KEY;
  if (!key) throw new SarvamError('SARVAM_API_KEY is not set on this deployment', { code: 'no_key' });
  return key;
}

async function call(path, init = {}) {
  const headers = { 'api-subscription-key': apiKey(), ...(init.headers || {}) };
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    // 402 means the account is out of credit: retrying cannot help.
    const detail = json?.error?.message || json?.detail || json?.message || text.slice(0, 300);
    throw new SarvamError(detail || `Sarvam returned ${res.status}`, {
      status: res.status,
      code: res.status === 402 ? 'credit_exhausted' : res.status === 401 || res.status === 403 ? 'auth' : 'api',
      body: json,
    });
  }
  return json;
}

export async function startExtractJob({ bytes, filename, mime, schema, language = 'en-IN', mode = 'basic' }) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime || 'application/pdf' }), filename || 'document.pdf');
  form.append('schema', JSON.stringify(schema));
  form.append('language', language);
  form.append('mode', mode);
  form.append('output_format', 'json');
  const out = await call('/doc-ai/v1/job/extract', { method: 'POST', body: form });
  if (!out?.job_id) throw new SarvamError('Document AI did not return a job id', { body: out });
  return out;
}

/**
 * Sarvam Prism, the decision model: a state plus typed questions in, a
 * calibrated probability for every option out, no generated text. Used here for
 * a decision the app actually has to make - which kind of document this is -
 * instead of asking a chat model and parsing its reply.
 */
/**
 * Embeddings from Sarvam Token Factory (EmbeddingGemma 2), used to pick the
 * clauses worth sending to the follow-up instead of sending every one.
 */
/**
 * Sarvam Dictate: speech to finished text, fillers removed, with the reader's
 * own vocabulary. Used here as the second ear for a spoken question - if the
 * speech recogniser hands back nothing, Dictate gets one attempt before the
 * reader is asked to repeat themselves.
 */
export async function dictate({ bytes, mime = 'audio/webm', language = 'hi-IN', mode = 'transcribe' }) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), 'question.webm');
  form.append('language_code', language);
  form.append('mode', mode);
  const out = await call('/v2/dictate', { method: 'POST', body: form });
  const text = String(out?.text || '').trim();
  return { text, transcript: String(out?.transcript || '').trim(), degraded: out?.degraded ?? null };
}

export async function embed(texts, model = 'embeddinggemma-2') {
  const out = await call('/v2/embeddings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, input: texts }),
  });
  const rows = Array.isArray(out?.data) ? out.data : [];
  const vectors = rows.map((r) => (Array.isArray(r?.embedding) ? r.embedding : null));
  return vectors.every(Boolean) && vectors.length ? vectors : null;
}

export async function decide({ state, questions, model = 'sarvam-prism' }) {
  return call('/v2/systemone', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, state, questions }),
  });
}

export async function getJobStatus(jobId) {
  return call(`/doc-ai/v1/job/${encodeURIComponent(jobId)}/status`);
}

export async function getJobResults(jobId) {
  return call(`/doc-ai/v1/job/${encodeURIComponent(jobId)}/results`);
}

// Structured output is enforced with a JSON Schema, so the model cannot answer
// in prose and cannot invent a field we did not ask for.
export async function chatJSON({ messages, schema, name = 'result', maxTokens = 2400, temperature = 0.25, attempts = 2 }) {
  let lastErr = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await chatJSONOnce({ messages, schema, name, maxTokens, temperature });
    } catch (err) {
      lastErr = err;
      // Only a malformed answer is worth a second try; a rejected key or an
      // empty balance will not improve.
      if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') throw err;
      if (i + 1 < attempts) await new Promise((r) => setTimeout(r, 400));
    }
  }
  throw lastErr;
}

async function chatJSONOnce({ messages, schema, name = 'result', maxTokens = 2400, temperature = 0.25 }) {
  const body = {
    model: 'sarvam-105b',
    messages,
    temperature,
    max_tokens: maxTokens,
    response_format: {
      type: 'json_schema',
      json_schema: { name, strict: true, schema },
    },
  };
  const out = await call('/v2/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const content = out?.choices?.[0]?.message?.content;
  if (!content) throw new SarvamError('Chat completion returned no content', { body: out });
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new SarvamError('Chat completion was not valid JSON', { body: content.slice(0, 400) });
  }
  return { data: parsed, usage: out.usage, raw: out };
}

export async function transcribe({ bytes, mime = 'audio/webm', filename = 'question.webm', language = 'hi-IN' }) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), filename);
  form.append('model', 'saaras:v4');
  if (language) form.append('language_code', language);
  const out = await call('/speech-to-text', { method: 'POST', body: form });
  return {
    transcript: (out?.transcript || '').trim(),
    language_code: out?.language_code || language || null,
  };
}

export async function speak({ text, language = 'hi-IN', speaker = 'ritu_hi_insurance' }) {
  const out = await call('/text-to-speech', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      text: text.slice(0, 2400),
      language_code: language,
      speaker,
      model: 'bulbul:v4-flash',
      output_audio_codec: 'mp3',
      speech_sample_rate: 22050,
      enable_preprocessing: true,
      pace: 0.98,
    }),
  });
  const b64 = out?.audios?.[0];
  if (!b64) throw new SarvamError('Text to speech returned no audio', { body: out });
  return Buffer.from(b64, 'base64');
}

/**
 * Sarvam Translate. Used for the languages the chat model will not write
 * cleanly on its own: an English draft goes in, the same verdict comes back in
 * the reader's language and script, with the figures untouched and the rupee
 * word in that language.
 */
const TRANSLATE_LIMIT = 1000; // mayura:v1 rejects anything longer

/** Split on sentence ends so each piece stays under the API's input limit. */
function chunkForTranslate(text, limit = TRANSLATE_LIMIT) {
  const parts = String(text).match(/[^.!?।]+[.!?।]*\s*/g) || [String(text)];
  const chunks = [];
  let current = '';
  for (const part of parts) {
    if ((current + part).length > limit && current) {
      chunks.push(current);
      current = part;
    } else {
      current += part;
    }
  }
  if (current) chunks.push(current);
  return chunks.map((c) => c.slice(0, limit)).filter((c) => c.trim());
}

export async function translateText({ text, target, source = 'en-IN' }) {
  const chunks = chunkForTranslate(text);
  const out = [];
  for (const chunk of chunks) {
    const res = await call('/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        input: chunk,
        source_language_code: source,
        target_language_code: target,
        model: 'mayura:v1',
      }),
    });
    const translated = String(res?.translated_text || '').trim();
    if (!translated) throw new SarvamError('Translate returned no text', { body: res });
    out.push(translated);
  }
  return out.join(' ');
}

/**
 * Language Identification: what language the document itself is written in, so
 * the verdict can open in the reader's language instead of always Hindi.
 */
export async function textLanguageId({ text }) {
  const out = await call('/text-lid', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input: String(text).slice(0, 900) }),
  });
  return { language_code: out?.language_code || null, script_code: out?.script_code || null };
}

/**
 * Transliteration: a party name or an address written in Latin, carried into the
 * script the verdict is read in, so the person named in the document is named
 * the way that reader would write them.
 */
export async function transliterate({ text, target, source = 'en-IN' }) {
  const out = await call('/transliterate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      input: String(text).slice(0, 200),
      source_language_code: source,
      target_language_code: target,
      numerals_format: 'international',
    }),
  });
  return String(out?.transliterated_text || '').trim();
}
