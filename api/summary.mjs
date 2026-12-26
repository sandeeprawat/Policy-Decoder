// Vercel entry point for the spoken summary. The logic lives in the Netlify
// function module so both hosts run exactly the same code.
import { run } from '../netlify/functions/summary.mjs';
import { makeHandler } from '../lib/vercel-adapter.mjs';

export const config = { api: { bodyParser: false } };
export default makeHandler(run);
