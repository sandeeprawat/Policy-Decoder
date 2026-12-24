// The limits the page is allowed to promise. The visitor-facing copy is written
// from this, so it cannot drift away from what the deployment actually does.

import {
  MAX_PAGES, PAGE_CAP, BUDGET_LIMIT_INR, DAILY_RUNS, VISITOR_RUNS_PER_DAY, VISITOR_ASKS_PER_DAY,
  EXTRACT_INR_PER_PAGE, TAIL_INR, budgetState, ledgerKind,
} from '../../lib/budget.mjs';
import { json, visitorId } from '../../lib/http.mjs';
import { LANGUAGES, DEFAULT_LANGUAGE } from '../../lib/languages.mjs';

export async function run(req) {
  const visitor = req ? visitorId(req) : null;
  const state = await budgetState(visitor);
  const ledger = await ledgerKind();
  return json({
    max_pages: MAX_PAGES,
    page_cap: PAGE_CAP,
    budget_inr: BUDGET_LIMIT_INR,
    inr_per_page: EXTRACT_INR_PER_PAGE,
    tail_inr: TAIL_INR,
    max_bytes: 6 * 1024 * 1024,
    remaining_inr: state.remaining_inr,
    daily_runs: DAILY_RUNS,
    runs_left_today: state.runs_left_today,
    visitor_limit: VISITOR_RUNS_PER_DAY,
    visitor_runs_today: state.visitor_runs,
    ledger,
    languages: LANGUAGES.map((l) => ({ code: l.code, name: l.name, english: l.english })),
    default_language: DEFAULT_LANGUAGE,
    visitor_asks_per_day: VISITOR_ASKS_PER_DAY,
  });
}

// Classic Netlify entry point.
function toRequest(event) {
  const qs = event.rawQuery ? `?${event.rawQuery}` : '';
  const headers = new Headers();
  for (const [k, v] of Object.entries(event.headers || {})) headers.set(k, v);
  return new Request(`https://policy-decoder.local${event.path || '/'}${qs}`, { method: event.httpMethod, headers });
}

export async function handler(event) {
  const res = await run(toRequest(event));
  const buf = Buffer.from(await res.arrayBuffer());
  const headers = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { statusCode: res.status, headers, body: buf.toString('base64'), isBase64Encoded: true };
}
