// Vercel entry point for the deployment limits.
import { run } from '../netlify/functions/config.mjs';
import { makeHandler } from '../lib/vercel-adapter.mjs';

export const config = { api: { bodyParser: false } };
export default makeHandler(run);
