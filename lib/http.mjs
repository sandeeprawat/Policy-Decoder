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

// The visitor key decides who a per-visitor allowance belongs to, so it has to
// come from a header the platform sets and the client cannot. x-forwarded-for
// is a list that the caller can start: taking its first entry let a script put
// a fresh fake IP on every request and walk past the per-visitor caps. The
// platform headers are used first, and a forwarded list is read from its last
// entry, which is the one the edge appended.
export function visitorId(req) {
  const forwarded = (req.headers.get('x-forwarded-for') || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const raw =
    req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-real-ip') ||
    req.headers.get('x-vercel-forwarded-for') ||
    forwarded[forwarded.length - 1] ||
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
