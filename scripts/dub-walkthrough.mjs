// Dubs the walkthrough with Sarvam Content Studio (dubbing).
//
// The video on the page is a Bulbul-narrated screencast of the live site. This
// script sends that English narration to Content Studio and writes the Hindi
// dub back as public/demo-walkthrough.mp4, which is the file the page links to.
//
//   SARVAM_API_KEY=... node scripts/dub-walkthrough.mjs demo/narrated2.mp4
//
// Content Studio dubbing is asynchronous: create a job, PUT the file to the
// signed upload URL, start it, then poll live-status for the render and
// export-status for the download link.

import fs from 'node:fs';
import path from 'node:path';

const KEY = process.env.SARVAM_API_KEY;
if (!KEY) throw new Error('SARVAM_API_KEY is not set');
const src = process.argv[2] || 'demo/narrated2.mp4';
const out = process.argv[3] || 'public/demo-walkthrough.mp4';
const BASE = 'https://api.sarvam.ai/dubbing/jobs';
const headers = { 'api-subscription-key': KEY };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const created = await fetch(BASE, {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify({
    src_lang: 'en-IN',
    target_langs: ['hi-IN'],
    num_speakers: 1,
    voice_cloning: true,
    register: 'auto',
    editor_flow: false,
    export_options: ['video'],
  }),
});
if (!created.ok) throw new Error(`create ${created.status} ${await created.text()}`);
const { job_id, upload_url } = (await created.json()).data;
console.log('job', job_id);

const bytes = fs.readFileSync(src);
const put = await fetch(upload_url, {
  method: 'PUT',
  headers: { 'content-type': 'video/mp4', 'x-ms-blob-type': 'BlockBlob' },
  body: bytes,
});
if (!put.ok) throw new Error(`upload ${put.status} ${await put.text()}`);

const started = await fetch(`${BASE}/${job_id}/start`, {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: '{}',
});
if (!started.ok) throw new Error(`start ${started.status} ${await started.text()}`);

for (let i = 0; i < 60; i += 1) {
  const live = await fetch(`${BASE}/${job_id}/live-status`, { headers });
  const data = (await live.json()).data;
  console.log(data.status, data.progress, data.current_step_label);
  if (data.status === 'completed' || data.status === 'partial_failure') break;
  if (data.status === 'failed') throw new Error(data.error_message || 'dubbing failed');
  await sleep(5000);
}

for (let i = 0; i < 30; i += 1) {
  const res = await fetch(`${BASE}/${job_id}/export-status`, { headers });
  const exports = (await res.json()).data.exports;
  const video = exports.find((e) => e.target_language === 'hi-IN' && e.export_type === 'video');
  if (video && video.status === 'completed' && video.download_url) {
    const file = await fetch(video.download_url);
    if (!file.ok) throw new Error(`download ${file.status}`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(await file.arrayBuffer()));
    console.log('wrote', out, fs.statSync(out).size, 'bytes');
    process.exit(0);
  }
  await sleep(5000);
}
throw new Error('export never completed');
