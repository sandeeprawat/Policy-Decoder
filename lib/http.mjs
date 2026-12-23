import crypto from 'node:crypto';

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function fail(status, error, message, extra = {}) {
  return json({ error, message, ...extra }, status);
}

export function visitorId(req) {
  const raw =
    req.headers.get('x-nf-client-connection-ip') ||
    (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'unknown';
  return crypto.createHash('sha256').update(`pd:${raw}`).digest('hex').slice(0, 24);
}

export function sarvamFailure(err) {
  if (err?.code === 'credit_exhausted') {
    return fail(402, 'credit_exhausted', 'The Sarvam account behind this app is out of credit. The sample analysis still works.');
  }
  if (err?.code === 'auth') {
    return fail(502, 'auth', 'The Sarvam API key on this deployment was rejected.');
  }
  if (err?.code === 'no_key') {
    return fail(500, 'no_key', 'SARVAM_API_KEY is not set on this deployment.');
  }
  return fail(502, 'sarvam', err?.message || 'Sarvam call failed');
}
