// A simulated Cloud API payload, run against the webhook the way Meta would
// call it. Proves the handshake, the parsing and the reply body without a Meta
// business account.
import { run } from '../netlify/functions/whatsapp.mjs';

const VERIFY = 'preview-token';
process.env.WHATSAPP_VERIFY_TOKEN = VERIFY;

function payload(message) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '102290129340398',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550000000', phone_number_id: '106540352242922' },
              contacts: [{ profile: { name: 'Preview' }, wa_id: '919876543210' }],
              messages: [{ from: '919876543210', id: 'wamid.PREVIEW', timestamp: '1766000000', ...message }],
            },
          },
        ],
      },
    ],
  };
}

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
};

// 1. Verification handshake, correct token.
{
  const res = await run(new Request(`https://x/api/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=42`));
  check('handshake with the right token returns the challenge', res.status === 200 && (await res.text()) === '42');
}

// 2. Verification handshake, wrong token.
{
  const res = await run(new Request('https://x/api/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42'));
  check('handshake with the wrong token is refused', res.status === 403);
}

// 3. A greeting.
{
  const res = await run(new Request('https://x/api/whatsapp', { method: 'POST', body: JSON.stringify(payload({ type: 'text', text: { body: 'hi' } })) }));
  const j = await res.json();
  check('a greeting gets the how-to reply', res.status === 200 && j.replies[0].mode === 'simulated' && j.replies.length === 1, JSON.stringify(j.replies[0]));
}

// 4. A document.
{
  const res = await run(new Request('https://x/api/whatsapp', {
    method: 'POST',
    body: JSON.stringify(payload({ type: 'document', document: { filename: 'rental.pdf', mime_type: 'application/pdf', id: 'MEDIA1' } })),
  }));
  const j = await res.json();
  check('a document is acknowledged by name', j.replies[0].type === 'document' && j.replies[0].delivered === false);
}

// 5. A voice note with nothing open.
{
  const res = await run(new Request('https://x/api/whatsapp', {
    method: 'POST',
    body: JSON.stringify(payload({ type: 'audio', audio: { id: 'MEDIA2', mime_type: 'audio/ogg' } })),
  }));
  const j = await res.json();
  check('a voice note is answered', j.replies[0].type === 'audio');
}

console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
