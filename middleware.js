// A single password on the whole site, in front of everything: the page, the
// sample files and every function. Edge middleware runs before the filesystem
// and before the functions, so an unauthenticated request is answered here and
// never reaches a stage that could call a paid API.
//
// The caps in lib/budget.mjs stay underneath as the second line: this gate
// answers "may this person in at all", those answer "how much may they spend".
//
// This is a demo deployment for a hackathon, so the door is not meant to be a
// secret: the login screen prints the username and password on the page, and
// one click takes you in. The gate is here so that a crawler or a link preview
// cannot start spending credit, not to keep a judge out.

export const config = { matcher: '/((?!_vercel/).*)' };

// The demo videos are the one thing a judge should be able to open straight
// from a link, in the submission and in the page's header. They are static
// files that spend no credit, so they skip the gate; the page and every
// function still need the password.
const VIDEO = /\.(mp4|webm|mov)$/i;

const COOKIE = 'pd_gate';
const MAX_AGE = 60 * 60 * 12;

function escape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// The cookie carries a digest of the credentials, so the browser never holds
// them and the check stays a single comparison in the edge.
async function digest(user, pass) {
  const bytes = new TextEncoder().encode(`policy-decoder:${user}:${pass}`);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compare without leaking length or position through timing.
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cookieValue(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

function basicOk(header, user, pass) {
  if (!header || !header.toLowerCase().startsWith('basic ')) return false;
  let decoded = '';
  try {
    decoded = atob(header.slice(6).trim());
  } catch {
    return false;
  }
  const split = decoded.indexOf(':');
  if (split < 0) return false;
  return same(decoded.slice(0, split), user) && same(decoded.slice(split + 1), pass);
}

function loginPage(user, pass, { wrong = false } = {}) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>FinePrint — demo access</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f4ef;
    color: #1b1a17; font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; padding: 24px; }
  .card { width: 100%; max-width: 420px; background: #fff; border: 1px solid #e2ddd2; border-radius: 16px;
    padding: 28px; box-shadow: 0 12px 32px rgba(27, 26, 23, .07); }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 650; letter-spacing: -.01em; }
  .mark { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px;
    background: #1b1a17; color: #fff; font-size: 15px; }
  h1 { font-size: 20px; margin: 18px 0 6px; letter-spacing: -.02em; }
  p { margin: 0 0 14px; color: #55524b; font-size: 14.5px; }
  .creds { border: 1px dashed #cfc9bb; border-radius: 10px; background: #faf8f3; padding: 12px 14px;
    font: 14px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; margin: 0 0 16px; }
  .creds b { font-weight: 600; }
  label { display: block; font-size: 13px; color: #55524b; margin: 10px 0 4px; }
  input { width: 100%; padding: 9px 11px; border: 1px solid #d8d2c4; border-radius: 8px; font: inherit;
    background: #fff; }
  button { width: 100%; margin-top: 16px; padding: 11px 14px; border: 0; border-radius: 9px; background: #1b1a17;
    color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  button:hover { background: #000; }
  .err { color: #a4341f; font-size: 13.5px; margin-top: 10px; }
  .foot { margin-top: 14px; font-size: 12.5px; color: #85817a; }
</style>
</head>
<body>
  <div class="card">
    <div class="brand"><span class="mark">&sect;</span> FinePrint</div>
    <h1>Demo access</h1>
    <p>This is a hackathon demo, so the door is open on purpose. The credentials are printed right here.</p>
    <div class="creds">
      Username: <b>${escape(user)}</b><br />
      Password: <b>${escape(pass)}</b>
    </div>
    <form method="POST" action="/_gate">
      <label for="u">Username</label>
      <input id="u" name="u" value="${escape(user)}" autocomplete="username" />
      <label for="p">Password</label>
      <input id="p" name="p" type="password" value="${escape(pass)}" autocomplete="current-password" />
      <button type="submit">Enter the demo &rarr;</button>
      ${wrong ? '<p class="err">Those did not match. Use the values printed above.</p>' : ''}
    </form>
    <p class="foot">Live analyses are capped per visitor and for the whole site each day, so the demo cannot run up a bill.</p>
  </div>
</body>
</html>`;
  return new Response(html, {
    status: wrong ? 401 : 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export default async function middleware(request) {
  const user = process.env.SITE_USER;
  const pass = process.env.SITE_PASSWORD;

  // No password configured means no gate, which is the old behaviour rather
  // than a broken site. The deployment always sets both.
  if (!user || !pass) return;

  const expected = await digest(user, pass);
  const url = new URL(request.url);

  // A video file, served as it is.
  if (VIDEO.test(url.pathname)) return;

  // 1. A session cookie from this login page.
  if (same(cookieValue(request, COOKIE), expected)) return;

  // 2. Basic auth, so `curl -u user:pass` and a scripted check still work.
  if (basicOk(request.headers.get('authorization'), user, pass)) return;

  // 3. The login form itself.
  if (url.pathname === '/_gate' && request.method === 'POST') {
    let form = null;
    try {
      form = await request.formData();
    } catch {
      form = null;
    }
    const u = form ? String(form.get('u') || '') : '';
    const p = form ? String(form.get('p') || '') : '';
    if (same(u, user) && same(p, pass)) {
      return new Response(null, {
        status: 303,
        headers: {
          location: '/',
          'set-cookie': `${COOKIE}=${expected}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`,
          'cache-control': 'no-store',
        },
      });
    }
    return loginPage(user, pass, { wrong: true });
  }

  // Anything else gets the page that shows the way in.
  return loginPage(user, pass);
}
