// Vercel entry point for the result stage. The logic lives in the Netlify function
// module so both hosts run exactly the same code.
import { run } from '../netlify/functions/result.mjs';
import { makeHandler } from '../lib/vercel-adapter.mjs';

export const config = { api: { bodyParser: false } };
export default makeHandler(run);
