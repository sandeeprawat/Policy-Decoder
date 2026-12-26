// A share link, so the person who has to make the decision can read the same
// analysis without running the document again. Nothing about the run is
// recomputed: the analysis the browser already has is stored once, under a
// random id, and served back through this deployment.
//
// Both files go into the same private blob store the spend ledger uses, and are
// read back through the function rather than by their blob URL, so a link only
// works through this app and nothing is enumerable.

import crypto from 'node:crypto';

export const MAX_PAYLOAD_BYTES = 600 * 1024;
export const MAX_AUDIO_BYTES = 900 * 1024;

const ID_RE = /^[a-f0-9]{32}$/;

function store() {
  if (!process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN) return null;
  return import('@vercel/blob');
}

export function newShareId() {
  return crypto.randomBytes(16).toString('hex');
}

export function isShareId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

const analysisPath = (id) => `pd/share/${id}/analysis.json`;
const audioPath = (id) => `pd/share/${id}/verdict.mp3`;

/** Store one analysis (and its audio, if any). Returns true when it landed. */
export async function saveShare({ id, payload, audio }) {
  const b = await store();
  if (!b) return false; // local dev without a blob store: sharing is off

  const json = JSON.stringify(payload);
  if (Buffer.byteLength(json) > MAX_PAYLOAD_BYTES) {
    const err = new Error('too_large');
    err.code = 'too_large';
    throw err;
  }

  const put = (path, body, contentType) =>
    b.put(path, body, { access: 'private', addRandomSuffix: false, contentType, allowOverwrite: true });

  await put(analysisPath(id), json, 'application/json');

  if (audio && audio.length) {
    if (audio.length > MAX_AUDIO_BYTES) {
      const err = new Error('audio_too_large');
      err.code = 'audio_too_large';
      throw err;
    }
    await put(audioPath(id), audio, 'audio/mpeg');
  }

  return true;
}

async function read(path) {
  const b = await store();
  if (!b) return null;
  try {
    const got = await b.get(path, { access: 'private' });
    if (!got || got.statusCode !== 200 || !got.stream) return null;
    return got;
  } catch {
    return null;
  }
}

/** The stored analysis, or null when the id is unknown. */
export async function readShare(id) {
  if (!isShareId(id)) return null;
  const got = await read(analysisPath(id));
  if (!got) return null;
  try {
    return JSON.parse(await new Response(got.stream).text());
  } catch {
    return null;
  }
}

/** The spoken verdict that was stored with it, or null. */
export async function readShareAudio(id) {
  if (!isShareId(id)) return null;
  const got = await read(audioPath(id));
  if (!got) return null;
  try {
    return Buffer.from(await new Response(got.stream).arrayBuffer());
  } catch {
    return null;
  }
}
