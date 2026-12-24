// Spend guards. Document AI is billed per page against the owner's Sarvam
// credit, so a public link without a cap is a way to burn someone's money.
// Three limits: a page cap per document, a per-visitor cooldown, and a global
// budget ceiling that stops live runs once the estimated spend is reached.

export const PAGE_CAP = Number(process.env.PAGE_CAP || 10);
export const BUDGET_LIMIT_INR = Number(process.env.BUDGET_LIMIT_INR || 12);
export const VISITOR_COOLDOWN_MIN = Number(process.env.VISITOR_COOLDOWN_MIN || 360);
export const EXTRACT_INR_PER_PAGE = 1; // Document AI Extract, basic mode, pay as you go
export const TAIL_INR = 1.6; // chat + speech for one run

// What a run can actually be, given both the page cap and the credit ceiling.
// The page shown to the visitor has to say this number, not the cap alone,
// because a document the ceiling refuses looks like a broken app.
export const AFFORDABLE_PAGES = Math.max(1, Math.floor((BUDGET_LIMIT_INR - TAIL_INR) / EXTRACT_INR_PER_PAGE));
export const MAX_PAGES = Math.min(PAGE_CAP, AFFORDABLE_PAGES);

const memory = new Map();

async function store() {
  try {
    const { getStore } = await import('@netlify/blobs');
    return getStore('policy-decoder');
  } catch {
    return null;
  }
}

async function read(key) {
  const s = await store();
  if (s) {
    try {
      const v = await s.get(key, { type: 'json' });
      if (v) return v;
    } catch {
      /* fall through to memory */
    }
  }
  return memory.get(key) || null;
}

async function write(key, value) {
  const s = await store();
  if (s) {
    try {
      await s.setJSON(key, value);
      return;
    } catch {
      /* fall through to memory */
    }
  }
  memory.set(key, value);
}

export function estimateRunInr(pages) {
  return pages * EXTRACT_INR_PER_PAGE + TAIL_INR;
}

export async function budgetState() {
  const state = (await read('spend')) || { spend_inr: 0, runs: 0 };
  return { ...state, limit_inr: BUDGET_LIMIT_INR, remaining_inr: Math.max(0, BUDGET_LIMIT_INR - state.spend_inr) };
}

export async function canStartRun({ pages, visitor }) {
  const estimate = estimateRunInr(pages);
  const state = await budgetState();
  if (state.spend_inr + estimate > BUDGET_LIMIT_INR) {
    return {
      ok: false,
      reason: 'budget',
      estimate_inr: estimate,
      message:
        `Live analysis is paused: this deployment's API credit allowance (${BUDGET_LIMIT_INR} rupees of estimated spend) ` +
        'is used up. The worked sample below runs on stored results and costs nothing.',
    };
  }
  if (visitor) {
    const key = `visitor:${visitor}`;
    const last = await read(key);
    if (last?.at) {
      const mins = (Date.now() - new Date(last.at).getTime()) / 60000;
      if (mins < VISITOR_COOLDOWN_MIN) {
        return {
          ok: false,
          reason: 'cooldown',
          message: `You have already run a live analysis here. Live runs are limited to one every ${Math.round(
            VISITOR_COOLDOWN_MIN / 60
          )} hours so the API credit lasts; the sample still works.`,
        };
      }
    }
  }
  return { ok: true, estimate_inr: estimate };
}

export async function recordRun({ estimateInr, visitor }) {
  const state = (await read('spend')) || { spend_inr: 0, runs: 0 };
  const next = {
    spend_inr: Math.round((state.spend_inr + estimateInr) * 100) / 100,
    runs: state.runs + 1,
    updated_at: new Date().toISOString(),
  };
  await write('spend', next);
  if (visitor) await write(`visitor:${visitor}`, { at: new Date().toISOString() });
  return next;
}
