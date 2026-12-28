// pdf.js is loaded lazily. If the CDN is unreachable the findings, the verdict
// and the audio still work; only the page viewer is lost, and it says so.
let pdfjsLib = null;
let pdfjsError = null;

async function loadPdfjs() {
  if (pdfjsLib || pdfjsError) return pdfjsLib;
  try {
    pdfjsLib = await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.7.76/build/pdf.worker.min.mjs';
    return pdfjsLib;
  } catch (err) {
    pdfjsError = err;
    const body = $('viewer-body');
    if (body) body.innerHTML = '<p class="skeleton" style="padding:18px">The page viewer could not load, so the document is not shown. Every finding below still carries its page number.</p>';
    const foot = $('viewer-foot');
    if (foot) foot.textContent = 'Page viewer unavailable in this browser session.';
    return null;
  }
}

const $ = (id) => document.getElementById(id);
const inr = (v) =>
  v === null || v === undefined || !Number.isFinite(v)
    ? '—'
    : '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(v));

const state = {
  pdfDoc: null,
  pageNum: 1,
  docType: '', // '' means detect it from the pages
  lang: 'hi-IN',
  languages: [{ code: 'hi-IN', name: 'हिन्दी', english: 'Hindi' }],
  recorder: null,
  chunks: [],
  data: null, // { analysis, findings, verdict_hi, verdict_source, contradictions, audio, source }
  selected: null,
  audioUrl: null,
  shared: false, // this view was opened from a share link
  shareLink: null,
};

/* ---------- progress ---------- */

const STEP_ORDER = ['upload', 'extract', 'price', 'findings', 'contradictions', 'voice'];

function resetSteps() {
  document.querySelectorAll('#steps li').forEach((li) => {
    li.classList.remove('active', 'done', 'failed');
  });
  $('progress-note').textContent = '';
}
function step(name, status, note) {
  const li = document.querySelector(`#steps li[data-step="${name}"]`);
  if (!li) return;
  li.classList.remove('active', 'done', 'failed');
  if (status) li.classList.add(status);
  if (note) $('progress-note').textContent = note;
}
function stepsDoneThrough(name) {
  const idx = STEP_ORDER.indexOf(name);
  STEP_ORDER.slice(0, idx + 1).forEach((s) => step(s, 'done'));
}

/* ---------- errors ---------- */

function showError(title, body) {
  $('error').hidden = false;
  $('error-title').textContent = title;
  $('error-body').textContent = body;
  $('progress').hidden = true;
}

async function api(path, options) {
  const res = await fetch(path, options);
  const type = res.headers.get('content-type') || '';
  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    if (type.includes('application/json')) {
      const j = await res.json().catch(() => null);
      if (j?.message) message = j.message;
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  if (type.includes('application/json')) return res.json();
  return res;
}

/* A Word file has no pages this browser can draw, so the viewer says what it
   has instead of showing an empty box: the file name, the fact that Document AI
   read it, and where to check any finding - the clause text printed under it. */
function showWordFile(file) {
  const body = $('viewer-body');
  if (!body) return;
  const name = (file && file.name) || 'your document';
  const kb = file ? Math.max(1, Math.round(file.size / 1024)) : null;
  body.innerHTML = `
    <div class="word-file" style="padding:22px 18px;text-align:center;color:var(--ink-2)">
      <div style="font-size:34px;line-height:1;margin-bottom:10px">\u{1F4C4}</div>
      <div style="font-weight:650;color:var(--ink);margin-bottom:6px">${escapeHtml(name)}</div>
      <div style="font-size:13px">Word file${kb ? ` · ${kb} KB` : ''} · read by Sarvam Document AI</div>
      <p style="font-size:13px;margin:12px 0 0">
        A Word file has no fixed pages for this browser to draw, so there is no page preview here.
        Every finding below shows the clause as printed, and that text is what to check against your file.
      </p>
    </div>`;
  const title = $('viewer-title');
  if (title) title.textContent = 'Your document';
  const foot = $('viewer-foot');
  if (foot) foot.textContent = 'Word file: no page preview, the clause text under each finding is the source.';
}

/* ---------- pdf viewer ---------- */

async function loadPdf(url) {
  const lib = await loadPdfjs();
  if (!lib) return false;
  try {
    state.pdfDoc = await lib.getDocument({ url, isEvalSupported: false }).promise;
    state.pageNum = 1;
    await renderPage(1);
    return true;
  } catch (err) {
    $('viewer-foot').textContent = 'The document could not be opened here. The page numbers below are still correct.';
    return false;
  }
}

async function renderPage(num) {
  if (!state.pdfDoc) return;
  if (!pdfjsLib) return;
  const page = await state.pdfDoc.getPage(num);
  const canvas = $('pdf-canvas');
  const bodyWidth = $('viewer-body').clientWidth || 380;
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, bodyWidth / base.width);
  const viewport = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  canvas.style.width = `${viewport.width / (window.devicePixelRatio || 1)}px`;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  $('page-label').textContent = `${num} / ${state.pdfDoc.numPages}`;
  state.pageNum = num;
  placeHighlight();
}

function placeHighlight() {
  const hl = $('highlight');
  const canvas = $('pdf-canvas');
  const box = state.selected?.bbox || state.selected?.region;
  if (!box || !state.selected || state.selected.page !== state.pageNum) {
    hl.hidden = true;
    return;
  }
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  hl.hidden = false;
  hl.style.left = `${canvas.offsetLeft + box[0] * w - 2}px`;
  hl.style.top = `${canvas.offsetTop + box[1] * h - 2}px`;
  hl.style.width = `${Math.max(6, (box[2] - box[0]) * w) + 4}px`;
  hl.style.height = `${Math.max(6, (box[3] - box[1]) * h) + 4}px`;
}

async function focusClause(id) {
  const clause = state.data?.analysis.clauses.find((c) => c.id === id);
  if (!clause) return;
  state.selected = clause;
  document.querySelectorAll('.finding').forEach((n) => n.classList.toggle('selected', n.dataset.id === id));
  if (clause.page !== state.pageNum) await renderPage(clause.page);
  placeHighlight();
  $('viewer-body').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ---------- rendering ---------- */

function renderAll(data) {
  state.data = data;
  $('hero').hidden = true;
  $('upload-panel').hidden = true;
  $('results').hidden = false;
  $('error').hidden = true;
  renderSummary();
  renderScenario();
  renderDates();
  renderVerdict();
  renderFindings();
  renderFlags();
  renderContradictions();
  renderMethod();
  renderShare();
  renderQuestions();
  const sampleAudio = data.verdicts && data.verdicts[state.lang] ? data.verdicts[state.lang].audio : null;
  if (sampleAudio || data.audio) {
    if (state.audioUrl && state.audioUrl.startsWith('blob:')) URL.revokeObjectURL(state.audioUrl);
    state.audioUrl = sampleAudio || data.audio;
    $('verdict-audio').src = state.audioUrl;
  }
  // The stored sample costs nothing, so the live question path stays off for it.
  // The worked sample carries the same analysis a live run produces, so the
  // spoken follow-up works on it too: a judge can ask a question out loud
  // without spending one of the three live runs. A question costs one model
  // call, which is capped per visitor.
  $('ask-card').hidden = false;
  loadNextStep();
  const first = data.analysis.clauses.find((c) => c.exposure_inr > 0) || data.analysis.clauses[0];
  if (first) focusClause(first.id);
}

// Cowork writes the next step: a short note built from the clauses that were
// found, in the reader's language. It is optional by design - if the agent is
// slow, the visitor is out of model calls, or anything else fails, no card
// appears and the page is exactly what it was before.
async function loadNextStep() {
  const card = $('next-card');
  if (!card) return;
  card.hidden = true;
  const analysis = state.data && state.data.analysis;
  if (!analysis || !analysis.clauses || !analysis.clauses.length) return;
  const asked = state.lang;
  try {
    const res = await api('/api/verdict', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ next: true, analysis, lang: asked }),
    });
    // The reader may have switched language while the agent was writing.
    if (!res || !res.note || asked !== state.lang) return;
    $('next-note').textContent = res.note;
    card.hidden = false;
  } catch {
    // No note, no card.
  }
}

function renderSummary() {
  const a = state.data.analysis;
  const doc = a.document;
  const kind = doc.type_label || 'Document';
  // A rental or a loan does not name an insurer, and saying so reads like a
  // failure. Name the side of the table the reading is done from instead.
  const side = {
    rental_agreement: "read from the tenant's side",
    loan: "read from the borrower's side",
    job_offer: "read from the candidate's side",
    health_insurance: "read from the policyholder's side",
  };
  const who = doc.insurer_or_lender || side[doc.type] || 'read from your side of the table';
  // The party named in the document, written in the reader's own script
  // (Sarvam Transliteration), so a Bengali reader sees the name as they would
  // write it rather than only in Latin.
  const partyLocal = state.data && state.data.party_local ? ` · ${state.data.party_local}` : '';
  const isInsurance = doc.type === 'health_insurance';
  const product = doc.product_name ? ` · ${doc.product_name}` : '';
  const sumSource = { document: 'from the document', supplied: 'entered by you', assumed: 'assumed, not stated in the document' }[
    doc.sum_insured_source
  ];
  const dropped = a.clauses_dropped_no_anchor;
  $('summary').innerHTML = `
    <div>
      <div class="doc-name">${escapeHtml(kind)}: ${escapeHtml(who)}${escapeHtml(partyLocal)}${escapeHtml(product)}</div>
      <div class="doc-sub">${a.document.type_source === 'user' ? 'type you picked · ' : ''}${
        a.document.type_source === 'prism' && a.document.type_confidence
          ? `type decided by Sarvam Prism at ${a.document.type_confidence} confidence · `
          : ''
      }${a.pages_processed ? a.pages_processed + ' pages read' : ''}${
    dropped ? ` · ${dropped} clause${dropped === 1 ? '' : 's'} dropped for having no page anchor` : ' · every clause anchored to a page'
  }</div>
    </div>
    ${
      isInsurance
        ? `<div class="stat"><div class="k">Sum insured</div><div class="v">${escapeHtml(doc.sum_insured_display)}</div><div class="doc-sub">${sumSource}</div></div>`
        : doc.monthly_rent_inr > 0
          ? `<div class="stat"><div class="k">Monthly rent</div><div class="v">${inr(doc.monthly_rent_inr)}</div><div class="doc-sub">from the document</div></div>`
          : ''
    }
    <div class="stat"><div class="k">Clauses priced</div><div class="v">${a.clauses_kept}</div></div>
    <div class="stat"><div class="k">${escapeHtml(doc.exposure_label || 'Worst case out of pocket')}</div><div class="v money">${inr(a.total_every_claim_inr)}</div></div>
    ${
      a.total_income_at_risk_inr > 0
        ? `<div class="stat"><div class="k">Income at risk</div><div class="v">${inr(a.total_income_at_risk_inr)}</div></div>`
        : ''
    }
  `;
}

function renderScenario() {
  const a = state.data.analysis;
  const s = a.scenario;
  const card = $('scenario-card');
  if (!s) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('scenario-title').textContent = s.key === 'rental_agreement' ? 'What this tenancy costs you' : 'What this loan really costs';
  $('scenario-headline').textContent = s.available ? `${s.headline_label}: ${inr(s.headline_inr)}` : '';
  $('scenario-lines').innerHTML = s.lines
    .map(
      (l) => `<div class="scenario-line">
        <div class="k">${escapeHtml(l.label)}</div>
        <div class="v">${escapeHtml(l.value)}<span class="d">${escapeHtml(l.detail || '')}</span></div>
      </div>`
    )
    .join('');
  const note = $('scenario-note');
  if (s.note) {
    note.hidden = false;
    note.textContent = s.note;
  } else {
    note.hidden = true;
  }
}


/* ---------- dates you cannot miss ---------- */

const DATE_TYPES = new Set(['notice_period', 'lock_in']);

function addDays(date, days) {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

function addMonths(date, months) {
  // setMonth alone rolls over: 30 August minus six months became 30 February,
  // which JavaScript turns into 2 March, and 30 April minus two months became
  // 2 March the same way. A notice deadline that lands in the wrong month is
  // exactly the kind of answer this app must not give, so the day is clamped
  // to the last day of the month the arithmetic actually lands in.
  const d = new Date(date.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}

const dayLabel = (d) =>
  d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function renderDates() {
  const a = state.data.analysis;
  const card = $('dates-card');
  const dated = a.clauses.filter((c) => DATE_TYPES.has(c.type) && (c.duration_days || c.duration_months));
  if (!dated.length) {
    card.hidden = true;
    return;
  }
  card.hidden = false;

  const rental = a.document.type === 'rental_agreement';
  $('dates-title').textContent = rental ? 'When you have to tell them' : 'When you have to act';
  $('dates-label').textContent = rental ? 'If you want to move out on' : 'If you want to close it on';
  $('dates-hint').textContent =
    'The document states the notice; the date is worked out from it in code. Set the day you want to be out, and this shows the last day you can tell them.';

  const input = $('dates-target');
  if (!input.value) {
    // Default to a date far enough out that the notice it implies is still
    // ahead of today. Sixty days put a two-month notice on today's date, so the
    // first thing a reader saw was "already past" on a document they had just
    // opened. The longest notice in the document decides how far out to go.
    const longestMonths = dated.reduce((m, c) => Math.max(m, c.duration_months || 0, c.duration_days ? Math.ceil(c.duration_days / 30) : 0), 0);
    const soon = addDays(new Date(), (longestMonths + 2) * 30);
    input.value = soon.toISOString().slice(0, 10);
  }

  const target = new Date(`${input.value}T00:00:00`);
  const lines = [];
  for (const c of dated) {
    const days = c.duration_days || (c.duration_months ? c.duration_months * 30 : 0);
    const exact = c.duration_days
      ? `${c.duration_days} day${c.duration_days === 1 ? '' : 's'}`
      : `${c.duration_months} month${c.duration_months === 1 ? '' : 's'}`;
    const when = c.duration_days ? addDays(target, -c.duration_days) : addMonths(target, -c.duration_months);
    const by = when < new Date() ? 'already past' : dayLabel(when);
    lines.push({
      label: `${c.title}${c.number ? ` · ${c.number}` : ''}`,
      value: by,
      detail: `${exact} of notice, page ${c.page}${c.exposure_inr > 0 ? ` · ${inr(c.exposure_inr)} if you get it wrong` : ''}`,
      past: when < new Date(),
    });
  }

  $('dates-lines').innerHTML = lines
    .map(
      (l) => `<div class="scenario-line${l.past ? ' past' : ''}">
        <div class="k">${escapeHtml(l.label)}</div>
        <div class="v">${escapeHtml(l.value)}<span class="d">${escapeHtml(l.detail)}</span></div>
      </div>`
    )
    .join('');
}

/* ---------- share a finished analysis ---------- */

function base64FromBuffer(buf) {
  const bytes = new Uint8Array(buf);
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

function renderShare() {
  const bar = $('share-bar');
  if (!bar) return;
  bar.hidden = false;
  state.shareLink = null;
  $('share-wa').hidden = false;
  $('voice-summary').hidden = false;
  const d = state.data;
  $('share-note').textContent = d?.source
    ? 'A link anyone can open. This one is the worked sample, so it carries no document of yours.'
    : 'A link anyone can open. It carries the clauses, the rupee figures, the verdict and the audio, and it costs nothing to open.';
}

function whatsappMessage(link) {
  const a = state.data?.analysis;
  const kind = a?.document?.type_label || 'document';
  const top = a?.clauses?.find((c) => c.exposure_inr > 0);
  const bits = [`FinePrint read this ${kind.toLowerCase()} and pinned every clause that costs money to its page.`];
  if (top) bits.push(`Biggest one: ${top.title}${top.number ? ` (clause ${top.number})` : ''} on page ${top.page}, about ${inr(top.exposure_inr)}.`);
  bits.push('Open it here, no sign-up:');
  return `${bits.join(' ')}\n${link}`;
}

async function shareToWhatsApp() {
  const wa = $('share-wa');
  const label = wa.textContent;
  wa.textContent = 'Making the link…';
  try {
    const link = await ensureShareLink();
    if (!link) throw new Error('the link could not be made');
    window.open(`https://wa.me/?text=${encodeURIComponent(whatsappMessage(link))}`, '_blank', 'noopener');
    wa.textContent = 'WhatsApp opened';
  } catch (err) {
    wa.textContent = 'Try again';
    $('share-note').textContent = err.message || 'WhatsApp could not be opened.';
  } finally {
    setTimeout(() => { wa.textContent = label; }, 6000);
  }
}

async function makeVoiceSummary() {
  const d = state.data;
  if (!d) return;
  const btn = $('voice-summary');
  const box = $('voice-summary-box');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Recording…';
  try {
    const res = await api('/api/summary', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ analysis: d.analysis, findings: d.findings, lang: state.lang }),
    });
    const bytes = Uint8Array.from(atob(res.audio_base64), (ch) => ch.charCodeAt(0));
    const blob = new Blob([bytes], { type: res.audio_mime || 'audio/mpeg' });
    const url = URL.createObjectURL(blob);
    box.hidden = false;
    $('voice-summary-audio').src = url;
    const dl = $('voice-summary-dl');
    dl.href = url;
    dl.download = `policy-decoder-summary-${res.language || state.lang}.mp3`;
    const secs = res.seconds_estimate ? `${res.seconds_estimate} seconds` : 'short';
    $('voice-summary-note').textContent =
      `About ${secs}. It names the clauses that carry money and what each costs, and nothing else. WhatsApp cannot attach a file for you, so download it and attach it in the chat.`;
    btn.textContent = 'Recorded';
  } catch (err) {
    btn.textContent = 'Try again';
    box.hidden = false;
    $('voice-summary-note').textContent = err.message || 'The summary could not be recorded.';
  } finally {
    btn.disabled = false;
    setTimeout(() => { if (btn.textContent === 'Recorded') btn.textContent = label; }, 6000);
  }
}

async function ensureShareLink() {
  if (state.shareLink) return state.shareLink;
  const d = state.data;
  if (!d) return null;
  const res = await api('/api/share', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      analysis: d.analysis,
      findings: d.findings,
      verdict_hi: d.verdict_hi,
      verdict_source: d.verdict_source,
      verdict_note: d.verdict_note,
      contradictions: d.contradictions,
      lang: state.lang,
      audio_base64: await audioBase64(),
    }),
  });
  state.shareLink = `${location.origin}/?share=${encodeURIComponent(res.id)}`;
  return state.shareLink;
}

async function audioBase64() {
  const src = $('verdict-audio')?.src || '';
  if (!src.startsWith('blob:')) return null;
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    return buf.byteLength < 900 * 1024 ? base64FromBuffer(buf) : null;
  } catch {
    return null;
  }
}

async function makeShareLink() {
  const d = state.data;
  if (!d) return;
  const btn = $('share-btn');
  btn.disabled = true;
  btn.textContent = 'Making the link…';
  try {
    const link = await ensureShareLink();
    if (!link) throw new Error('the link could not be made');
    $('share-wa').hidden = false;
    const field = $('share-url');
    field.hidden = false;
    field.value = link;
    field.select();
    let copied = false;
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
    } catch {
      copied = false;
    }
    btn.textContent = copied ? 'Copied' : 'Select the link above';
    $('share-note').textContent = copied
      ? 'Copied. Anyone with the link can open it, so send it only to people you want to read it.'
      : 'The link is in the box. Copy it from there.';
  } catch (err) {
    btn.textContent = 'Try again';
    $('share-note').textContent = err.message || 'The link could not be made.';
  } finally {
    btn.disabled = false;
    setTimeout(() => {
      if (btn.textContent === 'Copied' || btn.textContent === 'Select the link above') btn.textContent = 'Copy a link';
    }, 6000);
  }
}

/* ---------- questions worth asking ---------- */

const SUGGESTED = {
  rental_agreement: [
    'Can the landlord keep my deposit?',
    'What happens if I leave before the lock-in ends?',
    'How much notice must I give before moving out?',
    'Who pays maintenance and repairs?',
  ],
  loan: [
    'What does paying it off early cost me?',
    'What is the real interest rate after fees?',
    'What happens if I miss an EMI?',
    'Is insurance bundled into this loan?',
  ],
  health_insurance: [
    'What is not covered in the first year?',
    'What is my room rent limit?',
    'How much do I pay myself before a claim?',
    'Which hospitals are in the network?',
  ],
  job_offer: [
    'What do I owe if I leave early?',
    'How long is the probation period?',
    'What part of my pay is variable?',
    'What am I giving up in IP?',
  ],
};

function renderQuestions() {
  const box = $('ask-suggest');
  if (!box) return;
  const type = state.data?.analysis?.document?.type;
  const list = SUGGESTED[type] || [];
  box.innerHTML = list
    .map((q) => `<button type="button" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`)
    .join('');
  box.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      $('ask-text').value = b.dataset.q;
      sendQuestion({});
    });
  });
}

function renderVerdict() {
  const d = state.data;
  // The worked samples carry a recorded verdict in every language the app
  // offers, so picking a language and opening a sample really is that language.
  const perLang = d.verdicts ? d.verdicts[state.lang] : null;
  $('verdict-text').textContent = (perLang && perLang.text) || d.verdict_hi || '';
  if (perLang && perLang.audio) {
    state.audioUrl = perLang.audio;
    $('verdict-audio').src = perLang.audio;
  }
  const L = state.languages.find((l) => l.code === (d.language || state.lang));
  if (L) $('verdict-lang').textContent = L.name;
  const tag = $('verdict-source');
  // Say which Sarvam product actually wrote this verdict. A translated one is
  // Sarvam Translate's work, not 105B's, and the reader can see the difference.
  const src = (perLang && perLang.source) || d.verdict_source;
  tag.textContent =
    src === 'fallback' ? 'composed in code' : src === 'translated' ? 'translated by Sarvam Translate' : 'written by Sarvam 105B';
  tag.className = `tag ${src === 'fallback' ? 'fallback' : 'model'}`;
  const note = $('verdict-note');
  // The worked samples ship with one recorded verdict, in Hindi. If the reader
  // picked another language and then opened a sample, say so here rather than
  // letting them think the language choice was ignored.
  const sampleLang = d.source ? (d.source.language || 'hi-IN') : null;
  const sampleMismatch = sampleLang && sampleLang !== (d.language || state.lang) && !perLang;
  if (d.verdict_note) {
    note.hidden = false;
    note.textContent = d.verdict_note;
  } else if (sampleMismatch) {
    const want = state.languages.find((l) => l.code === state.lang);
    note.hidden = false;
    note.textContent =
      `This worked sample ships with the verdict recorded when it was read, in ${(state.languages.find((l) => l.code === sampleLang) || {}).english || 'Hindi'}. ` +
      `Upload your own document to hear it in ${want ? want.english : 'your language'}.`;
  } else {
    note.hidden = true;
  }
}

function renderFindings() {
  const a = state.data.analysis;
  const byId = new Map(a.clauses.map((c) => [c.id, c]));
  const list = state.data.findings?.length ? state.data.findings : [];
  const container = $('findings');
  $('findings-count').textContent = `${a.clauses_kept} clauses carry a page anchor`;

  const ordered = list
    .map((f) => ({ f, c: byId.get(f.clause_id) }))
    .filter((x) => x.c)
    .sort((x, y) => y.c.exposure_inr - x.c.exposure_inr);

  container.innerHTML = ordered
    .map(({ f, c }, i) => {
      const risk = c.bucket === 'rejection_risk';
      const exposure = c.exposure_inr > 0 ? inr(c.exposure_inr) : '—';
      const atStake = state.data?.analysis?.document?.at_stake_label || 'at stake';
      const payer = state.data?.analysis?.document?.payer_label || 'you pay';
      const capLabel = c.exposure_inr > 0 ? (risk ? atStake : payer) : risk ? 'can void the deal' : 'no cap read';
      return `
      <div class="finding" data-id="${c.id}">
        <div class="finding-top">
          <div class="rank">${i + 1}</div>
          <div>
            <h3>${escapeHtml(c.title)}${c.number ? ` <span class="muted">· ${escapeHtml(c.number)}</span>` : ''}</h3>
            <div class="chips">
              <span class="chip type">${escapeHtml(c.type.replace(/_/g, ' '))}</span>
              <span class="chip page" data-page="${c.page}">page ${c.page}</span>
              ${risk ? `<span class="chip risk">${escapeHtml(c.trigger || 'rejection risk')}</span>` : ''}
              ${c.confidence !== null && c.confidence !== undefined ? `<span class="chip conf">confidence ${c.confidence.toFixed(2)}</span>` : ''}
              ${f.derived ? '<span class="chip conf">wording composed in code</span>' : ''}
            </div>
          </div>
          <div class="exposure"><div class="amt">${exposure}</div><div class="cap">${capLabel}</div></div>
        </div>
        <p>${escapeHtml(f.why_it_costs)}</p>
        <p class="todo"><b>Do this:</b> ${escapeHtml(f.what_to_do)}</p>
        <div class="formula"><b>How the number is computed:</b> ${escapeHtml(c.formula)}</div>
        ${c.assumptions?.length ? `<div class="assume">Assumptions: ${escapeHtml(c.assumptions.join('; '))}</div>` : ''}
        <details>
          <summary>Read the clause as printed</summary>
          <blockquote>${escapeHtml(c.text)}</blockquote>
        </details>
      </div>`;
    })
    .join('');

  container.querySelectorAll('.finding').forEach((node) => {
    node.addEventListener('click', (ev) => {
      const pageChip = ev.target.closest('.chip.page');
      if (pageChip) {
        ev.stopPropagation();
        const id = node.dataset.id;
        focusClause(id);
        return;
      }
      if (ev.target.closest('details') || ev.target.closest('summary')) return;
      focusClause(node.dataset.id);
    });
  });
}

function renderFlags() {
  const a = state.data.analysis;
  // A stored sample carries the flags as they were generated, before they were
  // grouped, so the grouping is applied here as well: one line per issue,
  // naming every clause and page behind it.
  const raw = a.red_flags || [];
  const byLabel = new Map();
  const flags = [];
  for (const f of raw) {
    const seen = byLabel.get(f.label);
    if (seen) {
      if (f.clause_id && !seen.clause_ids.includes(f.clause_id)) seen.clause_ids.push(f.clause_id);
      if (f.page && !seen.pages.includes(f.page)) seen.pages.push(f.page);
      seen.exposure_inr = Math.max(seen.exposure_inr || 0, f.exposure_inr || 0) || null;
      continue;
    }
    const entry = {
      label: f.label,
      page: f.page,
      clause_id: f.clause_id,
      clause_ids: f.clause_id ? [f.clause_id] : [],
      pages: f.page ? [f.page] : [],
      exposure_inr: f.exposure_inr || null,
    };
    byLabel.set(f.label, entry);
    flags.push(entry);
  }
  const card = $('flags-card');
  if (!flags.length) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('flags-score').textContent = `${flags.length} issue${flags.length === 1 ? '' : 's'} flagged · ${a.red_flag_score}/100 unusual for a ${escapeHtml(
    (a.document.type_label || 'document').toLowerCase()
  )}`;
  $('flags').innerHTML = flags
    .map((f) => {
      const pages = (f.pages && f.pages.length ? f.pages : [f.page]).filter(Boolean);
      const ids = (f.clause_ids && f.clause_ids.length ? f.clause_ids : [f.clause_id]).filter(Boolean);
      const where = pages.length
        ? `page${pages.length === 1 ? '' : 's'} ${pages.join(', ')}`
        : 'page not anchored';
      const many = ids.length > 1 ? ` · ${ids.length} clauses` : '';
      return `
    <div class="contradiction">
      ${escapeHtml(f.label)}
      <div class="pages">${where}${many}${f.exposure_inr ? ` · ${inr(f.exposure_inr)}` : ''}</div>
    </div>`;
    })
    .join('');
}

function renderContradictions() {
  const list = state.data.contradictions || [];
  const card = $('contradictions-card');
  if (!list.length) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  // A document arguing with itself is a finding in its own right, not two
  // separate flags: both clauses, both pages, and what the disagreement costs.
  $('contradictions').innerHTML = list
    .map(
      (x) => `
    <div class="contradiction">
      <strong>${escapeHtml(x.title_a || 'One clause')} and ${escapeHtml(x.title_b || 'another clause')} disagree</strong>
      <div>${escapeHtml(x.issue)}</div>
      ${x.consequence ? `<div class="muted">${escapeHtml(x.consequence)}</div>` : ''}
      <div class="pages">page ${x.page_a ?? '?'} · clause ${escapeHtml(String(x.clause_a_id || ''))} &nbsp;vs&nbsp; page ${
        x.page_b ?? '?'
      } · clause ${escapeHtml(String(x.clause_b_id || ''))}${x.exposure_inr ? ` · ${inr(x.exposure_inr)} at stake` : ''}</div>
    </div>`
    )
    .join('');
}

function renderMethod() {
  const a = state.data.analysis;
  const parts = [];
  const docType = a.document.type;
  if (a.document.type_source === 'prism') {
    parts.push(
      `Which kind of document this is was decided by Sarvam Prism, the decision model, at ${a.document.type_confidence} confidence` +
        `${a.document.type_from && a.document.type_from !== a.document.type ? ` (the extractor first guessed ${a.document.type_from})` : ''}.`
    );
  }
  parts.push(
    'The headline figure adds up each distinct limit once, as if every one of them bit at the same time, so treat it as the size of the exposure rather than a settlement.'
  );
  if (docType === 'health_insurance') {
    parts.push(
      `Worked examples assume a metro private hospital: room ${inr(8000)}/day for 4 days, ICU ${inr(18000)}/day for 2 days, ` +
        'and associated medical costs at 2.5× the room rate. Sub-limits are priced against reference bills printed in the code.'
    );
  } else if (docType === 'rental_agreement') {
    parts.push(
      `Figures are worked from the monthly rent printed in the agreement, or ${inr(30000)} where it does not print one, and a two-year horizon.`
    );
  } else if (docType === 'job_offer') {
    parts.push(
      `Figures are worked from the monthly pay printed in the offer, or ${inr(100000)} where it does not print one.`
    );
  } else if (docType === 'loan') {
    parts.push('Figures are worked from the loan amount printed in the agreement, with the stated rate applied over the stated term.');
  }
  if (a.document.sum_insured_source !== 'document' && a.document.type === 'health_insurance') {
    parts.push(
      `This document does not print a sum insured, so the figures use ${a.document.sum_insured_display} ` +
        `(${a.document.sum_insured_source === 'supplied' ? 'the amount you entered' : 'a default'}).`
    );
  }
  $('method-assumptions').textContent = parts.join(' ');
  // The stored samples carry a file name and a page count, not a title and a
  // publisher, so this says what it actually has instead of printing "undefined".
  const src = state.data.source;
  const title = src && (src.title || src.name);
  const pages = src && (src.pages_used || (src.pages ? `${src.pages} pages read` : ''));
  const foot = [
    title ? `Sample: ${title}.` : '',
    pages ? `${pages}.` : '',
    src && src.publisher ? `Published by ${src.publisher}.` : '',
  ].filter(Boolean).join(' ');
  $('viewer-foot').textContent = foot || 'Your document. Click any finding to jump to its page.';
  $('viewer-title').textContent = src ? 'Sample document' : 'Your document';
}

/* ---------- flows ---------- */

async function loadSample(name = 'rental') {
  $('error').hidden = true;
  $('progress').hidden = true;
  try {
    const picked = SAMPLES[name] || SAMPLES.rental;
    const data = await fetch(picked.json).then((r) => {
      if (!r.ok) throw new Error('The sample data did not load.');
      return r.json();
    });
    data.verdict_source = data.verdict_source || 'model';
    data.audio = data.audio || null;
    await loadPdf(picked.pdf);
    renderAll(data);
    stepsDoneThrough('voice');
  } catch (err) {
    showError('The sample did not load', err.message);
  }
}

async function runLive(file) {
  $('error').hidden = true;
  $('results').hidden = true;
  $('upload-panel').hidden = true;
  $('progress').hidden = false;
  resetSteps();
  step('upload', 'active', 'Reading the PDF in your browser…');

  try {
    // Local page count and preview first, so the user sees the document immediately.
    const buf = await file.arrayBuffer();
    const isWord = /\.docx$/i.test(file.name || '') || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (isWord) {
      // pdf.js cannot draw a Word file, and leaving the box empty made it look
      // as if the upload had failed.
      state.pdfDoc = null;
      showWordFile(file);
      $('upload-meta').textContent = `${file.name} · Word file · ${(file.size / 1048576).toFixed(1)} MB`;
    } else {
      const lib = await loadPdfjs();
      if (lib) {
        try {
          state.pdfDoc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
          await renderPage(1);
        } catch {
          state.pdfDoc = null;
        }
      }
      const pages = state.pdfDoc ? state.pdfDoc.numPages : null;
      $('upload-meta').textContent = `${file.name}${pages ? ` · ${pages} pages` : ''} · ${(file.size / 1048576).toFixed(1)} MB`;
    }

    const sum = Number($('sum-insured').value) || null;
    const form = new FormData();
    form.append('file', file);

    step('upload', 'done');
    step('extract', 'active', 'Document AI is reading the pages. This is the slow part, usually 10 to 60 seconds.');
    const start = await api('/api/analyze', { method: 'POST', body: form });

    // Poll until the job finishes.
    let status = 'pending';
    for (let i = 0; i < 90; i += 1) {
      await new Promise((r) => setTimeout(r, 2500));
      const s = await api(`/api/status?job=${encodeURIComponent(start.job_id)}`);
      status = s.status;
      if (s.done) break;
    }
    if (status !== 'completed' && status !== 'partially_completed') {
      throw new Error(`Document AI finished with status "${status}". The document may be a scan it could not read.`);
    }
    step('extract', 'done');
    step('price', 'active', 'Attaching a page anchor to every clause and computing the rupees in code.');
    const docParam = state.docType ? `&doc=${encodeURIComponent(state.docType)}` : '';
    const analysis = await api(`/api/result?job=${encodeURIComponent(start.job_id)}${sum ? `&sum=${sum}` : ''}${docParam}`);
    step('price', 'done');

    // The document knows what language it is written in (Sarvam Language
    // Identification). Unless the reader has already chosen one, open in that
    // language: a Bengali rental agreement should not start in Hindi.
    //
    // English is the exception, and it was a real defect: the picker opens on
    // Hindi, a Hindi reader leaves it there, and an English document then had
    // the picker silently switched to English - so a reader who chose Hindi got
    // an English verdict, English findings and an English share card. Detection
    // may move a reader to the language the document is written in, never away
    // from the one already showing on their screen.
    const detected = analysis?.document?.detected_language;
    if (detected && detected !== 'en-IN' && !state.langPicked && state.languages.some((l) => l.code === detected)) {
      state.lang = detected;
      const sel = $('lang');
      if (sel) sel.value = detected;
      const L = state.languages.find((l) => l.code === detected);
      if (L) {
        $('verdict-lang').textContent = L.name;
        const al = $('ask-lang');
        if (al) al.textContent = `in ${L.english}`;
      }
    }

    step('findings', 'active', 'Sarvam 105B is writing the plain-English findings and the Hindi script.');
    const [verdict, contradictions] = await Promise.all([
      api('/api/verdict', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ analysis, lang: state.lang }),
      }).catch((e) => ({ findings: [], verdict_hi: '', source: 'fallback', note: e.message })),
      api('/api/contradictions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(analysis),
      }).catch(() => ({ contradictions: [] })),
    ]);
    step('findings', 'done');
    step('contradictions', 'done', contradictions.note || '');

    step('voice', 'active', 'Bulbul is recording the verdict.');
    let audio = null;
    try {
      const res = await fetch('/api/voice', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // The voice stage only speaks a script this deployment just wrote, so
        // the verdict carries a token over the exact text and it travels back
        // with the request. Without it the gate answers 403 and the verdict
        // arrives silent, which is what happened on the live site.
        body: JSON.stringify({ text: verdict.verdict_hi, lang: state.lang, voice_token: verdict.voice_token }),
      });
      if (res.ok) audio = URL.createObjectURL(await res.blob());
    } catch {
      /* the text still stands on its own */
    }
    step('voice', audio ? 'done' : 'failed', audio ? '' : 'The voice could not be generated; the script is shown as text.');

    renderAll({
      analysis,
      findings: verdict.findings || [],
      verdict_hi: verdict.verdict_hi || '',
      verdict_source: verdict.source || 'fallback',
      verdict_note: verdict.note || null,
      party_local: verdict.party_local || null,
      contradictions: contradictions.contradictions || [],
      audio,
      source: null,
    });
  } catch (err) {
    document.querySelectorAll('#steps li.active').forEach((li) => {
      li.classList.remove('active');
      li.classList.add('failed');
    });
    showError('That document could not be analysed', err.message);
  }
}

/* ---------- wiring ---------- */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SAMPLES = {
  rental: { json: '/sample/rental.json', pdf: '/sample/rental.pdf' },
  loan: { json: '/sample/loan.json', pdf: '/sample/loan.pdf' },
  insurance: { json: '/sample/sample.json', pdf: '/sample/specimen.pdf' },
};
document.querySelectorAll('[data-sample]').forEach((b) => {
  b.addEventListener('click', () => loadSample(b.dataset.sample));
});
$('error-sample').addEventListener('click', () => loadSample('rental'));
$('file-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) runLive(file);
});
$('page-prev').addEventListener('click', () => state.pageNum > 1 && renderPage(state.pageNum - 1));
$('page-next').addEventListener('click', () =>
  state.pdfDoc && state.pageNum < state.pdfDoc.numPages ? renderPage(state.pageNum + 1) : null
);
window.addEventListener('resize', () => placeHighlight());

const drop = $('drop');
['dragenter', 'dragover'].forEach((evt) =>
  drop.addEventListener(evt, (e) => {
    e.preventDefault();
    drop.classList.add('over');
  })
);
['dragleave', 'drop'].forEach((evt) =>
  drop.addEventListener(evt, (e) => {
    e.preventDefault();
    drop.classList.remove('over');
  })
);
drop.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) runLive(file);
});

// A live run shows the upload panel with the sum insured field.
document.querySelector('label[for="file-input"]').addEventListener('click', () => {
  $('upload-panel').hidden = false;
});


/* ---------- document type and the real page limit ---------- */

document.querySelectorAll('#doc-types .chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    state.docType = chip.dataset.type || '';
    document.querySelectorAll('#doc-types .chip').forEach((c) => {
      c.setAttribute('aria-pressed', String(c === chip));
    });
  });
});

// The page copy states the limit this deployment actually enforces, taken from
// the deployment itself rather than typed into the HTML.
(async () => {
  try {
    const cfg = await api('/api/config');
    if (!cfg || !cfg.max_pages) return;
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
      'eleven', 'twelve'];
    const word = (v) => (v <= 12 ? words[v] : String(v)) || String(v);
    const n = cfg.max_pages;
    const copy = $('max-pages-copy');
    if (copy) copy.textContent = word(n);
    const vl = $('visitor-limit-copy');
    if (vl && cfg.visitor_limit) vl.textContent = word(cfg.visitor_limit);
    const cf = $('credit-floor-copy');
    if (cf && cfg.credit_floor_inr) cf.textContent = String(cfg.credit_floor_inr);
    const paused = $('paused-note');
    if (paused) paused.hidden = !cfg.paused;
    if (Array.isArray(cfg.languages) && cfg.languages.length) {
      state.languages = cfg.languages;
      const sel = $('lang');
      sel.innerHTML = cfg.languages
        .map((l) => `<option value="${escapeHtml(l.code)}">${escapeHtml(l.name)} · ${escapeHtml(l.english)}</option>`)
        .join('');
      sel.value = state.lang;
      sel.addEventListener('change', () => {
        state.lang = sel.value;
        state.langPicked = true;
        const L = state.languages.find((l) => l.code === state.lang);
        if (L) $('verdict-lang').textContent = L.name;
        const al = $('ask-lang');
        if (al) al.textContent = L ? `in ${L.english}` : '';
        // A worked sample is already read: swap in its verdict for the picked
        // language instead of asking the reader to run the document again.
        if (state.data && state.data.verdicts && state.data.verdicts[state.lang]) {
          renderVerdict();
        }
        if (state.data && state.data.analysis) loadNextStep();
      });
      const L = cfg.languages.find((l) => l.code === state.lang);
      if (L) {
        $('verdict-lang').textContent = L.name;
        $('ask-lang').textContent = `in ${L.english}`;
      }
    }
    const meta = $('upload-meta');
    if (meta) meta.textContent = `PDF, up to ${n} page${n === 1 ? '' : 's'}, ${Math.round((cfg.max_bytes || 6291456) / 1048576)} MB.`;
  } catch {
    /* the static copy already states the conservative limit */
  }
})();


/* ---------- ask a question about this document ---------- */

function askStatus(text) {
  $('ask-status').textContent = text || '';
}

function renderAnswer(res) {
  const box = $('ask-answer');
  box.hidden = false;
  $('ask-answer-text').textContent = res.answer || '';
  $('ask-citations').innerHTML = (res.citations || [])
    .map((c) => `<span class="ask-cite">page ${c.page}${c.number ? ` · clause ${escapeHtml(String(c.number))}` : ''} · ${escapeHtml(c.title)}</span>`)
    .join('');
  if (res.audio_base64) {
    const bytes = Uint8Array.from(atob(res.audio_base64), (ch) => ch.charCodeAt(0));
    const blob = new Blob([bytes], { type: res.audio_mime || 'audio/mpeg' });
    $('ask-audio').src = URL.createObjectURL(blob);
  } else {
    $('ask-audio').removeAttribute('src');
  }
  if (res.note) askStatus(res.note);
  else if (!res.in_document) askStatus('The document does not answer that, so no clause is cited.');
  else askStatus('');
}

async function sendQuestion({ audio } = {}) {
  const analysis = state.data?.analysis;
  if (!analysis) return;
  const typed = $('ask-text').value.trim();
  if (!audio && !typed) {
    askStatus('Ask out loud, or type the question.');
    return;
  }
  askStatus('Listening to the clauses…');
  const form = new FormData();
  form.append('analysis', JSON.stringify(analysis));
  form.append('lang', state.lang);
  if (typed) form.append('question', typed);
  if (audio) form.append('audio', audio, 'question.webm');
  try {
    const res = await api('/api/ask', { method: 'POST', body: form });
    renderAnswer(res);
  } catch (err) {
    askStatus(err.message);
  }
}

$('share-btn')?.addEventListener('click', makeShareLink);
$('share-wa')?.addEventListener('click', shareToWhatsApp);
$('voice-summary')?.addEventListener('click', makeVoiceSummary);
$('dates-target')?.addEventListener('change', () => {
  if (state.data) renderDates();
});

$('ask-send').addEventListener('click', () => sendQuestion({}));
$('ask-text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendQuestion({});
});

$('ask-record').addEventListener('click', async () => {
  const btn = $('ask-record');
  if (state.recorder && state.recorder.state === 'recording') {
    state.recorder.stop();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.chunks = [];
    const rec = new MediaRecorder(stream);
    state.recorder = rec;
    rec.ondataavailable = (e) => e.data.size && state.chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((tr) => tr.stop());
      btn.textContent = 'Ask a question';
      const blob = new Blob(state.chunks, { type: 'audio/webm' });
      if (blob.size > 0) await sendQuestion({ audio: blob });
    };
    rec.start();
    btn.textContent = 'Stop and send';
    askStatus('Recording. Ask your question, then stop.');
    setTimeout(() => {
      if (rec.state === 'recording') rec.stop();
    }, 20000);
  } catch {
    askStatus('The microphone is not available in this browser, so type the question instead.');
  }
});

/* ---------- open a shared analysis ---------- */

async function openShared(shareId) {
  $('hero').hidden = true;
  $('progress').hidden = false;
  $('progress').querySelector('.steps').hidden = true;
  $('progress-note').textContent = 'Opening a shared analysis…';
  try {
    const res = await fetch(`/api/share?id=${encodeURIComponent(shareId)}`, { cache: 'no-store' });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.message || `the shared copy could not be read (${res.status})`);
    }
    const payload = await res.json();
    if (!payload?.analysis?.clauses?.length) throw new Error('the shared copy has no clauses in it');
    $('progress').hidden = true;
    $('progress').querySelector('.steps').hidden = false;
    state.shared = true;
    renderAll({
      analysis: payload.analysis,
      findings: payload.findings || [],
      verdict_hi: payload.verdict_hi || '',
      verdict_source: payload.verdict_source || 'fallback',
      verdict_note: payload.verdict_note || null,
      contradictions: payload.contradictions || [],
      audio: payload.has_audio === false ? null : `/api/share?id=${encodeURIComponent(shareId)}&audio=1`,
      source: null,
    });
    const when = payload.shared_at ? new Date(payload.shared_at).toLocaleString('en-IN') : null;
    $('share-title').textContent = 'You are reading a shared analysis';
    $('share-note').textContent = when
      ? `Made on ${when}. Nothing is recomputed here: this is the copy that was shared, so opening it costs nothing.`
      : 'Nothing is recomputed here: this is the copy that was shared.';
    $('share-btn').hidden = true;
    $('share-wa').hidden = true;
    $('voice-summary').hidden = true;
    // Nothing to show in the viewer: the document itself was never shared.
    const viewer = document.querySelector('.viewer');
    if (viewer) viewer.hidden = true;
  } catch (err) {
    $('progress').hidden = true;
    $('progress').querySelector('.steps').hidden = false;
    showError('That shared link did not open', err.message || 'The link may have been mistyped.');
  }
}

(() => {
  const params = new URLSearchParams(location.search);
  const share = params.get('share');
  if (share) openShared(share);
})();
