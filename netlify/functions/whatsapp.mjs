// WhatsApp, wired but not connected.
//
// What this is: the real Cloud API shape. The GET side is Meta's webhook
// verification handshake, and the POST side parses a genuine Cloud API payload:
// entry -> changes -> value -> messages, with text, document and audio message
// types. When WHATSAPP_TOKEN and WHATSAPP_PHONE_ID are set it replies through
// graph.facebook.com. When they are not, it answers with the exact JSON body it
// would have sent and marks it "simulated", so the flow can be demonstrated and
// tested without a Meta business account.
//
// What this is not: a live WhatsApp number. Nothing here has been through Meta's
// business verification, and until that exists no message reaches a real phone.
// The preview page says the same thing in the same words.

import { json } from '../../lib/http.mjs';

const GRAPH = 'https://graph.facebook.com/v21.0';

function textReply(to, body) {
  return {
    messaging_product: 'whatsapp',
    to,
    type: 'text',
    text: { preview_url: true, body },
  };
}

/** What the bot says to each kind of incoming message. */
function answer(message) {
  const type = message?.type;
  if (type === 'text') {
    const body = String(message.text?.body || '').trim().toLowerCase();
    if (/^(hi|hello|hey|namaste|नमस्ते|help|start)\b/.test(body) || body === '') {
      return (
        'Send me a rental agreement, a loan paper or an insurance policy as a PDF, and I will send back the clauses ' +
        'that cost you money, each with the page it is on and what it can cost you. Then you can ask me questions ' +
        'about it by voice note.'
      );
    }
    return (
      'I work on documents, not general questions. Send the PDF you are about to sign and I will tell you which ' +
      'clauses cost you money, with the page for each one.'
    );
  }
  if (type === 'document') {
    const name = message.document?.filename || 'your document';
    return (
      `Got ${name}. Reading it now. This preview stops here: the live bot would run Document AI, price every ` +
      'clause, and send back the findings with page numbers, then take a voice question about them.'
    );
  }
  if (type === 'audio' || type === 'voice') {
    return 'Voice questions work once a document is open. Send the PDF first, then ask out loud.';
  }
  return 'Send me a PDF to read, or a voice note about the document you already sent.';
}

async function deliver(payload) {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_ID;
  if (!token || !phoneId) return { delivered: false, mode: 'simulated', payload };

  try {
    const res = await fetch(`${GRAPH}/${phoneId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) return { delivered: false, mode: 'failed', status: res.status, body, payload };
    return { delivered: true, mode: 'live', body, payload };
  } catch (err) {
    return { delivered: false, mode: 'failed', error: String(err?.message || err), payload };
  }
}

export async function run(req) {
  const url = new URL(req.url);

  // 1. Meta's verification handshake. It only succeeds when the token matches,
  // which is what stops anyone else from registering this endpoint.
  if (req.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    const expected = process.env.WHATSAPP_VERIFY_TOKEN;
    if (mode === 'subscribe' && expected && token === expected) {
      return new Response(String(challenge || ''), { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    return json({ ok: false, error: 'verification_failed' }, 403);
  }

  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: 'body' }, 400);
  }

  // 2. The real payload shape: entry -> changes -> value -> messages.
  const replies = [];
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value || {};
      for (const message of value.messages || []) {
        const to = message.from;
        if (!to) continue;
        const reply = textReply(to, answer(message));
        const sent = await deliver(reply);
        replies.push({ to, type: message.type, mode: sent.mode, delivered: sent.delivered });
      }
    }
  }

  // Meta wants a 200 quickly, and retries anything else.
  return json({ ok: true, received: replies.length, replies });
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
