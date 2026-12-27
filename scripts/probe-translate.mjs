const K = process.env.K;
const line = 'The deposit you paid is Rs 84,000 and it comes back only after you hand over the keys.';
(async () => {
  for (const t of ['bn-IN', 'od-IN', 'ml-IN', 'pa-IN']) {
    const r = await fetch('https://api.sarvam.ai/translate', {
      method: 'POST',
      headers: { 'api-subscription-key': K, 'content-type': 'application/json' },
      body: JSON.stringify({
        input: line,
        source_language_code: 'en-IN',
        target_language_code: t,
        model: 'mayura:v1',
      }),
    });
    const body = await r.text();
    console.log(t, r.status, body.slice(0, 160));
  }
})();
