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
export const BUDGET_LIMIT_INR = Number(process.env.BUDGET_LIMIT_INR || 12);
export const DAILY_RUNS = Number(process.env.DAILY_RUNS || 15);
export const VISITOR_RUNS_PER_DAY = Number(process.env.VISITOR_RUNS_PER_DAY || 3);
export const VISITOR_ASKS_PER_DAY = Number(process.env.VISITOR_ASKS_PER_DAY || 8);
export const DAILY_ASKS = Number(process.env.DAILY_ASKS || 40);
export const VISITOR_COOLDOWN_MIN = Number(process.env.VISITOR_COOLDOWN_MIN || 2);
// The stages after Extract also spend credit: the chat calls for the findings,
// the script and the contradiction pass, and the speech that reads the verdict
// out. They were reachable without any allowance of their own, so a loop on
// /api/voice could burn speech credit while the run caps sat untouched. Each of
// those stages now takes one marker per call, per visitor and for the whole day.
export const VISITOR_MODEL_CALLS_PER_DAY = Number(process.env.VISITOR_MODEL_CALLS_PER_DAY || 20);
export const DAILY_MODEL_CALLS = Number(process.env.DAILY_MODEL_CALLS || 80);
// Share links write to storage rather than spending credit, but an open write
// endpoint is still a way to fill someone's bucket, so they are counted too.
export const VISITOR_SHARES_PER_DAY = Number(process.env.VISITOR_SHARES_PER_DAY || 10);
export const DAILY_SHARES = Number(process.env.DAILY_SHARES || 60);
export const EXTRACT_INR_PER_PAGE = 1; // Document AI Extract, basic mode, pay as you go
export const TAIL_INR = 1.6; // chat + speech for one run

// What a run can actually be, given both the page cap and the credit ceiling.
export const AFFORDABLE_PAGES = Math.max(1, Math.floor((BUDGET_LIMIT_INR - TAIL_INR) / EXTRACT_INR_PER_PAGE));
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

export function estimateRunInr(pages) {
  return pages * EXTRACT_INR_PER_PAGE + TAIL_INR;
}

export async function budgetState(visitor) {
  const u = await usageToday(visitor);
  const spend = u.pages * EXTRACT_INR_PER_PAGE + u.runs * TAIL_INR;
  return {
    day: u.day,
    spend_inr: Math.round(spend * 100) / 100,
    runs: u.runs,
    limit_inr: BUDGET_LIMIT_INR,
    remaining_inr: Math.max(0, Math.round((BUDGET_LIMIT_INR - spend) * 100) / 100),
    daily_runs: DAILY_RUNS,
    runs_left_today: Math.max(0, DAILY_RUNS - u.runs),
    visitor_runs: u.visitorRuns,
    visitor_limit: VISITOR_RUNS_PER_DAY,
  };
}

/** The spoken follow-up costs speech-to-text, a chat call and speech again, so
 * it is rationed too, separately from full runs. */
export async function canAsk(visitor) {
  const day = istDay();
  const allPrefix = `pd/${day}/ask/`;
  const minePrefix = visitor ? `pd/${day}/askv/${visitor}/` : null;
  const all = await listNames(allPrefix);
  const allNames = all === null ? [...memory.keys()].filter((k) => k.startsWith(allPrefix)) : all;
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
  if (allNames.length >= DAILY_ASKS) {
    return {
      ok: false,
      reason: 'ask_daily',
      message: 'The question allowance for today is used up. It opens again tomorrow, and the written findings are unaffected.',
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
  if (u.runs >= DAILY_RUNS) {
    return {
      ok: false,
      reason: 'daily_runs',
      estimate_inr: estimate,
      message:
        `Live analysis has had its ${DAILY_RUNS} runs for today, so the credit is not drained in one go. It opens ` +
        'again tomorrow. The worked sample below costs nothing and runs on stored results.',
    };
  }
  const spend = u.pages * EXTRACT_INR_PER_PAGE + u.runs * TAIL_INR;
  if (spend + estimate > BUDGET_LIMIT_INR) {
    return {
      ok: false,
      reason: 'budget',
      estimate_inr: estimate,
      message:
        `Live analysis has used today's ₹${BUDGET_LIMIT_INR} credit allowance for this deployment. It opens again ` +
        'tomorrow. The worked sample below costs nothing and runs on stored results.',
    };
  }
  return { ok: true, estimate_inr: estimate };
}

export async function recordRun({ pages, visitor }) {
  const day = istDay();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await writeMarker(`pd/${day}/all/p${pages}-${stamp}.json`);
  if (visitor) await writeMarker(`pd/${day}/v/${visitor}/${stamp}.json`);
  return budgetState(visitor);
}

/** The allowance for the paid stages after Extract: findings, script,
 * contradictions and speech. One marker per call, so a retry loop is counted
 * the same way a new visitor is. */
export async function canModelCall(visitor) {
  const day = istDay();
  const allPrefix = `pd/${day}/call/`;
  const minePrefix = visitor ? `pd/${day}/callv/${visitor}/` : null;

  const all = await listNames(allPrefix);
  const allCount = all === null ? memoryCount(allPrefix) : all.length;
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
  if (allCount >= DAILY_MODEL_CALLS) {
    return {
      ok: false,
      reason: 'call_daily',
      message: 'The site has used its model calls for today. They open again tomorrow; the worked samples still open for free.',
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
  const allPrefix = `pd/${day}/shr/`;
  const minePrefix = visitor ? `pd/${day}/shrv/${visitor}/` : null;

  const all = await listNames(allPrefix);
  const allCount = all === null ? memoryCount(allPrefix) : all.length;
  const mine = minePrefix ? await listNames(minePrefix) : null;
  const mineCount = minePrefix ? (mine === null ? memoryCount(minePrefix) : mine.length) : 0;

  if (visitor && mineCount >= VISITOR_SHARES_PER_DAY) {
    return {
      ok: false,
      reason: 'share_visitor',
      message: `You have made ${VISITOR_SHARES_PER_DAY} share links today, which is the limit per visitor. The analysis on screen still works.`,
    };
  }
  if (allCount >= DAILY_SHARES) {
    return { ok: false, reason: 'share_daily', message: 'The site has made its share links for today. It opens again tomorrow.' };
  }
  return { ok: true };
}

export async function recordShare(visitor) {
  const day = istDay();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await writeMarker(`pd/${day}/shr/${stamp}.json`);
  if (visitor) await writeMarker(`pd/${day}/shrv/${visitor}/${stamp}.json`);
}
