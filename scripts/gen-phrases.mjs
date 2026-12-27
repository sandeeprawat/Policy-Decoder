const K = process.env.K;
const lines = {
  open: 'The things that matter most in this document.',
  close: 'The full analysis is in the app.',
  rupees: 'about 1,00,000 rupees',
  nomoney: 'No clause carried a rupee figure, so nothing is spoken as a number here.',
};
const targets = ['bn-IN', 'ml-IN', 'od-IN', 'pa-IN'];
(async () => {
  const out = {};
  for (const t of targets) {
    out[t] = {};
    for (const [k, v] of Object.entries(lines)) {
      const r = await fetch('https://api.sarvam.ai/translate', {
        method: 'POST',
        headers: { 'api-subscription-key': K, 'content-type': 'application/json' },
        body: JSON.stringify({ input: v, source_language_code: 'en-IN', target_language_code: t, model: 'mayura:v1' }),
      });
      const j = await r.json();
      out[t][k] = j.translated_text;
    }
  }
  console.log(JSON.stringify(out, null, 1));
})();
