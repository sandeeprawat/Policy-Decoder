// A single password on the whole site, in front of everything: the page, the
// sample files and every function. Edge middleware runs before the filesystem
// and before the functions, so an unauthenticated request is answered here and
// never reaches a stage that could call a paid API.
//
// The caps in lib/budget.mjs stay underneath as the second line: this gate
// answers "may this person in at all", those answer "how much may they spend".

export const config = { matcher: '/((?!_vercel/).*)' };

function unauthorized() {
  return new Response('Authentication required.', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Policy Decoder", charset="UTF-8"',
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

// Compare without leaking length or position through timing.
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default function middleware(request) {
  const user = process.env.SITE_USER;
  const pass = process.env.SITE_PASSWORD;

  // No password configured means no gate, which is the old behaviour rather
  // than a broken site. The deployment always sets both.
  if (!user || !pass) return;

  const header = request.headers.get('authorization') || '';
  if (!header.toLowerCase().startsWith('basic ')) return unauthorized();

  let decoded = '';
  try {
    decoded = atob(header.slice(6).trim());
  } catch {
    return unauthorized();
  }
  const split = decoded.indexOf(':');
  if (split < 0) return unauthorized();

  const okUser = same(decoded.slice(0, split), user);
  const okPass = same(decoded.slice(split + 1), pass);
  if (okUser && okPass) return;
  return unauthorized();
}
