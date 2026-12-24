// Vercel entry point for the spoken follow-up.
import { run } from '../netlify/functions/ask.mjs';
import { makeHandler } from '../lib/vercel-adapter.mjs';

export const config = { api: { bodyParser: false } };
export default makeHandler(run);
