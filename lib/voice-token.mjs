// The voice stage is the cheapest to call and the easiest to loop: it takes
// text and returns speech, which is billed per character. A visitor could skip
// the whole pipeline and POST the same 2,400 characters all day.
//
// So /api/voice only speaks text that /api/verdict just produced: the verdict
// response carries a token that is an HMAC over the language and the exact
// script, and the voice stage refuses anything without a matching one. The
// secret is the deployment's own site password, which is already in the
// environment, so nothing new has to be configured.

import crypto from 'node:crypto';

function secret() {
  return process.env.VOICE_TOKEN_SECRET || process.env.SITE_PASSWORD || '';
}

export function voiceToken(text, lang) {
  const key = secret();
  if (!key) return null; // no secret configured (local dev): no token to check
  return crypto.createHmac('sha256', `pd-voice:${key}`).update(`${lang}\n${text}`).digest('hex').slice(0, 32);
}

export function voiceTokenOk(text, lang, token) {
  const key = secret();
  if (!key) return true; // local dev without a site password
  if (typeof token !== 'string' || !token) return false;
  const expected = voiceToken(text, lang);
  if (!expected || expected.length !== token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}
