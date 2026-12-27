// Spend guards. Document AI is billed per page against the owner's Sarvam
// credit, so a public link without a cap is a way to burn someone's money.
//
// The ledger lives in a private Vercel Blob store, not in process memory: a
// serverless function forgets everything between invocations and scales out
// under load, so an in-memory counter would let a script walk straight past it.
// Nothing is ever read back either. Every run writes one tiny marker blob whose
// name carries the page count, and the counts come from listing the names. That
// keeps the whole limiter to two list calls and one write, with no read-modify-
// write race to lose.
//
// Three limits: a page cap per document, a per-visitor daily allowance, and a
// daily ceiling for the whole deployment, counted both in runs and in rupees.

export const PAGE_CAP = Number(process.env.PAGE_CAP || 10);
export const VISITOR_RUNS_PER_DAY = Number(process.env.VISITOR_RUNS_PER_DAY || 3);
export const VISITOR_ASKS_PER_DAY = Number(process.env.VISITOR_ASKS_PER_DAY || 8);
export const VISITOR_COOLDOWN_MIN = Number(process.env.VISITOR_COOLDOWN_MIN || 2);
// The site has no daily ceiling of its own: the owner asked for it to come off so
// a busy day is not refused. The one stop that stays is a floor on the Sarvam
// credit itself, because a rotating-IP drain is a thing a per-visitor cap cannot
// see. Below this balance live work pauses and says so.
export const CREDIT_FLOOR_INR = Number(process.env.CREDIT_FLOOR_INR || 100);
// The balance the owner read off the Sarvam dashboard when the floor was set. It
// is only used when the balance cannot be read from the API, and every run since
// is subtracted from it, so the floor still has a number to work with.
export const CREDIT_BALANCE_INR = Number(process.env.CREDIT_BALANCE_INR || 0);
// The stages after Extract also spend credit: the chat calls for the findings,
// the script and the contradiction pass, and the speech that reads the verdict
// out. They were reachable without any allowance of their own, so a loop on
// /api/voice could burn speech credit while the run caps sat untouched. Each of
// those stages now takes one marker per call, per visitor and for the whole day.
export const VISITOR_MODEL_CALLS_PER_DAY = Number(process.env.VISITOR_MODEL_CALLS_PER_DAY || 20);
// Share links write to storage rather than spending credit, but an open write
// endpoint is still a way to fill someone's bucket, so they are counted too.
export const VISITOR_SHARES_PER_DAY = Number(process.env.VISITOR_SHARES_PER_DAY || 10);
export const EXTRACT_INR_PER_PAGE = 1; // Document AI Extract, basic mode, pay as you go
export const TAIL_INR = 1.6; // chat + speech for one run

// What a run can actually be, given the page cap and the floor we refuse to
// spend through.
export const AFFORDABLE_PAGES = Math.max(1, Math.floor((CREDIT_FLOOR_INR - TAIL_INR) / EXTRACT_INR_PER_PAGE));
export const MAX_PAGES = Math.min(PAGE_CAP, AFFORDABLE_PAGES);

const memory = new Map(); // only used when no blob store is available (local dev)

/** The day the limits reset on, in IST, because the people using this are in India. */
export function istDay(now = Date.now()) {
  return new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

async function blob() {
  if (!process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    return await import('@vercel/blob');
  } catch {
    return null;
  }
}

async function listNames(prefix) {
  const b = await blob();
  if (!b) return null;
  try {
    const { blobs } = await b.list({ prefix, limit: 1000 });
    return blobs.map((x) => x.pathname);
  } catch {
    return null;
  }
}

async function writeMarker(pathname) {
  const b = await blob();
  if (!b) {
    memory.set(pathname, true);
    return;
  }
  try {
    await b.put(pathname, '{}', {
      access: 'private',
      addRandomSuffix: false,
      contentType: 'application/json',
    });
  } catch {
    memory.set(pathname, true);
  }
}

function memoryCount(prefix) {
  let n = 0;
  for (const key of memory.keys()) if (key.startsWith(prefix)) n += 1;
  return n;
}

function memoryPages(prefix) {
  let pages = 0;
  for (const key of memory.keys()) {
    if (!key.startsWith(prefix)) continue;
    const m = key.slice(prefix.length).match(/^p(\d+)-/);
    if (m) pages += Number(m[1]);
  }
  return pages;
}

/** Runs and pages recorded today, for the whole deployment and for one visitor. */
export async function usageToday(visitor) {
  const day = istDay();
  const allPrefix = `pd/${day}/all/`;
  const visitorPrefix = visitor ? `pd/${day}/v/${visitor}/` : null;

  const all = await listNames(allPrefix);
  const allNames = all === null ? [...memory.keys()].filter((k) => k.startsWith(allPrefix)) : all;
  const runs = allNames.length;
  const pages = allNames.reduce((sum, name) => {
    const m = name.slice(allPrefix.length).match(/^p(\d+)-/);
    return sum + (m ? Number(m[1]) : 0);
  }, 0);

  let visitorRuns = 0;
  if (visitorPrefix) {
    const mine = await listNames(visitorPrefix);
    visitorRuns = mine === null ? memoryCount(visitorPrefix) : mine.length;
  }

  return { day, runs, pages, visitorRuns };
}

/** Which ledger is answering: the shared blob store, or process memory in local dev. */
export async function ledgerKind() {
  const names = await listNames('pd/__probe__/');
  return names === null ? 'memory' : 'blob';
}

/** Rupees of live work recorded since the floor was configured. One marker per
 * run, carrying its page count, so the arithmetic is ours and does not need a
 * read of the balance to stay honest. */
export async function spendSinceStart() {
  // Versioned on purpose. The first ledger counted every attempt as a full run,
  // failed and retried runs included, and on Dec 27 it had drifted far enough
  // from the dashboard that the demo paused itself at a credit balance of 832
  // against a floor of 100. The epoch is part of the path so a corrected ledger
  // starts clean instead of arguing with its own history.
  const prefix = 'pd/spend/e2/';
  const names = await listNames(prefix);
  const list = names === null ? [...memory.keys()].filter((k) => k.startsWith(prefix)) : names;
  const pages = list.reduce((sum, name) => {
    const m = name.slice(prefix.length).match(/^p(\d+)-/);
    return sum + (m ? Number(m[1]) : 0);
  }, 0);
  return pages * EXTRACT_INR_PER_PAGE + list.length * TAIL_INR;
}

// Where the floor's number comes from.
//
// Sarvam publishes the credit balance as a figure on its dashboard (Settings ->
// Billing, "Credits Left") and documents no account endpoint for it, so this
// asks the API first and, when that answers nothing usable, falls back to the
// deployment's own meter: CREDIT_BALANCE_INR is the balance the owner read off
// the dashboard when the floor was set, and every run since is subtracted from
// it. A balance that cannot be read is never treated as zero, so an unknown
// number cannot silently shut the demo. Any 402 from Sarvam remains the last
// line, and it is answered with the same paused message.
const BALANCE_PATHS = ['/v1/account/credits', '/v1/credits', '/credits', '/v1/billing/credits', '/v1/account/balance'];
let balanceCache = { at: 0, value: null, source: 'unknown' };

function numberIn(json) {
  if (!json || typeof json !== 'object') return null;
  const keys = ['credits_left', 'credits_remaining', 'credit_balance', 'balance_inr', 'balance', 'credits', 'amount', 'inr'];
  for (const k of keys) {
    const v = json[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  for (const v of Object.values(json)) {
    if (v && typeof v === 'object') {
      const inner = numberIn(v);
      if (inner !== null) return inner;
    }
  }
  return null;
}

async function readBalance() {
  const key = process.env.SARVAM_API_KEY;
  if (!key) return null;
  for (const path of BALANCE_PATHS) {
    try {
      const res = await fetch(`https://api.sarvam.ai${path}`, { headers: { 'api-subscription-key': key } });
      if (!res.ok) continue;
      const json = await res.json().catch(() => null);
      const n = numberIn(json);
      if (n !== null) return { inr: n, source: `api:${path}` };
    } catch {
      /* try the next path */
    }
  }
  return null;
}

export const PAUSED_MESSAGE =
  `Live analysis is paused. The Sarvam credit behind this demo has reached its ₹${CREDIT_FLOOR_INR} floor, ` +
  'and live runs stop there so the account is never drained. The worked samples below still open in full and cost ' +
  'nothing, and any analysis already run still opens. Live analysis starts again as soon as credit is topped up.';

export async function creditState() {
  const now = Date.now();
  if (balanceCache.value !== null && now - balanceCache.at < 60_000) {
    return { balance_inr: balanceCache.value, source: balanceCache.source, paused: balanceCache.value <= CREDIT_FLOOR_INR };
  }
  const read = await readBalance();
  if (read) {
    balanceCache = { at: now, value: read.inr, source: read.source };
    return { balance_inr: read.inr, source: read.source, paused: read.inr <= CREDIT_FLOOR_INR };
  }
  if (CREDIT_BALANCE_INR > 0) {
    const spent = await spendSinceStart();
    const left = Math.round((CREDIT_BALANCE_INR - spent) * 100) / 100;
    balanceCache = { at: now, value: left, source: 'meter' };
    return { balance_inr: left, source: 'meter', paused: left <= CREDIT_FLOOR_INR };
  }
  return { balance_inr: null, source: 'unknown', paused: false };
}

export function estimateRunInr(pages) {
  return pages * EXTRACT_INR_PER_PAGE + TAIL_INR;
}

export async function budgetState(visitor) {
  const u = await usageToday(visitor);
  const spend = u.pages * EXTRACT_INR_PER_PAGE + u.runs * TAIL_INR;
  const credit = await creditState();
  return {
    day: u.day,
    spend_inr: Math.round(spend * 100) / 100,
    runs: u.runs,
    visitor_runs: u.visitorRuns,
    visitor_limit: VISITOR_RUNS_PER_DAY,
    paused: credit.paused,
    credit_floor_inr: CREDIT_FLOOR_INR,
    credit_source: credit.source,
  };
}

/** The spoken follow-up costs speech-to-text, a chat call and speech again, so
 * it is rationed too, separately from full runs. */
export async function canAsk(visitor) {
  const day = istDay();
  const minePrefix = visitor ? `pd/${day}/askv/${visitor}/` : null;
  const mine = minePrefix ? await listNames(minePrefix) : null;
  const mineCount = minePrefix ? (mine === null ? memoryCount(minePrefix) : mine.length) : 0;

  if (visitor && mineCount >= VISITOR_ASKS_PER_DAY) {
    return {
      ok: false,
      reason: 'ask_visitor',
      message:
        `You have asked ${mineCount} questions on this document, which is the limit of ${VISITOR_ASKS_PER_DAY} a day. ` +
        'The written findings and the page citations above are unaffected.',
    };
  }
  const credit = await creditState();
  if (credit.paused) {
    return {
      ok: false,
      reason: 'credit_floor',
      message: 'Live analysis is paused while the Sarvam credit behind this demo is topped up. The written findings already on screen are unaffected.',
    };
  }
  return { ok: true };
}

export async function recordAsk(visitor) {
  const day = istDay();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await writeMarker(`pd/${day}/ask/${stamp}.json`);
  if (visitor) await writeMarker(`pd/${day}/askv/${visitor}/${stamp}.json`);
}

export async function canStartRun({ pages, visitor }) {
  const estimate = estimateRunInr(pages);
  const u = await usageToday(visitor);

  if (visitor && u.visitorRuns >= VISITOR_RUNS_PER_DAY) {
    return {
      ok: false,
      reason: 'visitor',
      estimate_inr: estimate,
      message:
        `You have already run ${u.visitorRuns} live analyses here today, which is the limit of ${VISITOR_RUNS_PER_DAY} ` +
        'per visitor while the API credit lasts. The worked sample is below and costs nothing: it is the full ' +
        'eight-page policy, every clause anchored and the Hindi verdict recorded.',
    };
  }
  const credit = await creditState();
  if (credit.paused) {
    return { ok: false, reason: 'credit_floor', estimate_inr: estimate, message: PAUSED_MESSAGE };
  }
  return { ok: true, estimate_inr: estimate };
}

export async function recordRun({ pages, visitor }) {
  const day = istDay();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await writeMarker(`pd/${day}/all/p${pages}-${stamp}.json`);
  await writeMarker(`pd/spend/e2/p${pages}-${stamp}.json`);
  if (visitor) await writeMarker(`pd/${day}/v/${visitor}/${stamp}.json`);
  return budgetState(visitor);
}

/** The allowance for the paid stages after Extract: findings, script,
 * contradictions and speech. One marker per call, so a retry loop is counted
 * the same way a new visitor is. */
export async function canModelCall(visitor) {
  const day = istDay();
  const minePrefix = visitor ? `pd/${day}/callv/${visitor}/` : null;

  const mine = minePrefix ? await listNames(minePrefix) : null;
  const mineCount = minePrefix ? (mine === null ? memoryCount(minePrefix) : mine.length) : 0;

  if (visitor && mineCount >= VISITOR_MODEL_CALLS_PER_DAY) {
    return {
      ok: false,
      reason: 'call_visitor',
      message:
        `You have used this session's ${VISITOR_MODEL_CALLS_PER_DAY} model calls for today. ` +
        'The written findings already on screen are unaffected, and the worked samples still open for free.',
    };
  }
  const credit = await creditState();
  if (credit.paused) {
    return {
      ok: false,
      reason: 'credit_floor',
      message: 'Live analysis is paused while the Sarvam credit behind this demo is topped up. The written findings already on screen are unaffected.',
    };
  }
  return { ok: true };
}

export async function recordModelCall(visitor) {
  const day = istDay();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await writeMarker(`pd/${day}/call/${stamp}.json`);
  if (visitor) await writeMarker(`pd/${day}/callv/${visitor}/${stamp}.json`);
}

/** Share links cost storage, not credit, and are counted the same way. */
export async function canShare(visitor) {
  const day = istDay();
  const minePrefix = visitor ? `pd/${day}/shrv/${visitor}/` : null;

  const mine = minePrefix ? await listNames(minePrefix) : null;
  const mineCount = minePrefix ? (mine === null ? memoryCount(minePrefix) : mine.length) : 0;

  if (visitor && mineCount >= VISITOR_SHARES_PER_DAY) {
    return {
      ok: false,
      reason: 'share_visitor',
      message: `You have made ${VISITOR_SHARES_PER_DAY} share links today, which is the limit per visitor. The analysis on screen still works.`,
    };
  }
  return { ok: true };
}

export async function recordShare(visitor) {
  const day = istDay();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await writeMarker(`pd/${day}/shr/${stamp}.json`);
  if (visitor) await writeMarker(`pd/${day}/shrv/${visitor}/${stamp}.json`);
}
