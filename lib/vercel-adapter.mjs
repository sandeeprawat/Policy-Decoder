// Vercel runs Node functions with the (req, res) signature, while every stage
// in this app is written against the web-standard Request/Response pair. This
// adapter builds a Request from the Node request and writes the Response back.

// Vercel's Node runtime parses JSON, urlencoded and text bodies before the
// handler runs, and leaves multipart alone. Take whichever form the body
// arrived in so no stage loses its payload.
async function readBody(req) {
  const type = String(req.headers['content-type'] || '');

  if (type.startsWith('multipart/form-data')) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  if (req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body));

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export function makeHandler(run) {
  return async function handler(req, res) {
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
    const url = `${proto}://${host}${req.url || '/'}`;

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) v.forEach((one) => headers.append(k, one));
      else headers.set(k, String(v));
    }

    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);

    const request = new Request(url, { method: req.method, headers, body, duplex: 'half' });

    const response = await run(request);
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(Buffer.from(await response.arrayBuffer()));
  };
}
