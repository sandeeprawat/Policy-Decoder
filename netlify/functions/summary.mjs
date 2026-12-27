// Stage 9: a spoken summary of the issues, short enough to listen to.
//
// This is the piece that travels on WhatsApp: nobody listens to a four-minute
// reading of a contract, but thirty seconds naming the three clauses that will
// cost you money is worth sending to a family member.
//
// The script is composed in code, not by the model. It takes the findings that
// survived the verdict stage (already checked: known clause ids, no invented
// numbers) and joins their own sentences with the amount each one carries, so
// the recording cannot drift from the clauses: every sentence in it is a
// sentence already on screen, and every figure is a figure the code computed.
// Only the opening and closing lines are fixed phrases, one pair per language.

import { speak } from '../../lib/sarvam.mjs';
import { languageFor, isLanguage, scriptFit, DEFAULT_LANGUAGE } from '../../lib/languages.mjs';
import { canModelCall, recordModelCall } from '../../lib/budget.mjs';
import { json, fail, sarvamFailure, visitorId } from '../../lib/http.mjs';

const MAX_CHARS = 700;

const PHRASES = {
  'hi-IN': { open: 'इस दस्तावेज़ में सबसे ज़रूरी बातें।', close: 'पूरा विश्लेषण ऐप में देखें।' },
  'ta-IN': { open: 'இந்த ஆவணத்தில் மிக முக்கியமான விஷயங்கள்.', close: 'முழுப் பகுப்பாய்வையும் செயலியில் பாருங்கள்.' },
  'te-IN': { open: 'ఈ పత్రంలో అత్యంత ముఖ్యమైన విషయాలు.', close: 'పూర్తి విశ్లేషణను యాప్‌లో చూడండి.' },
  'mr-IN': { open: 'या दस्तऐवजातील सर्वात महत्त्वाच्या गोष्टी.', close: 'संपूर्ण विश्लेषण अ‍ॅपमध्ये पहा.' },
  'kn-IN': { open: 'ಈ ದಾಖಲೆಯಲ್ಲಿ ಮುಖ್ಯವಾದ ಅಂಶಗಳು.', close: 'ಪೂರ್ಣ ವಿಶ್ಲೇಷಣೆಯನ್ನು ಆ್ಯಪ್‌ನಲ್ಲಿ ನೋಡಿ.' },
  'gu-IN': { open: 'આ દસ્તાવેજની સૌથી મહત્વની બાબતો.', close: 'સંપૂર્ણ વિશ્લેષણ એપમાં જુઓ.' },
  'bn-IN': { open: 'এই নথিতে সবচেয়ে গুরুত্বপূর্ণ বিষয়গুলি।', close: 'সম্পূর্ণ বিশ্লেষণ অ্যাপটিতে রয়েছে।' },
  'ml-IN': { open: 'ഈ പ്രമാണത്തിൽ ഏറ്റവും പ്രധാനപ്പെട്ട കാര്യങ്ങൾ.', close: 'പൂർണ്ണമായ വിശകലനം ആപ്ലിക്കേഷനിൽ ഉണ്ട്.' },
  'od-IN': { open: 'ଏହି ଦସ୍ତାବିଜରେ ସର୍ବାଧିକ ଗୁରୁତ୍ୱପୂର୍ଣ୍ଣ ବିଷୟଗୁଡ଼ିକ।', close: 'ସମ୍ପୂର୍ଣ୍ଣ ବିଶ୍ଳେଷଣ ଆପ୍‌ରେ ଅଛି।' },
  'pa-IN': { open: 'ਉਹ ਚੀਜ਼ਾਂ ਜੋ ਇਸ ਦਸਤਾਵੇਜ਼ ਵਿੱਚ ਸਭ ਤੋਂ ਵੱਧ ਮਹੱਤਵਪੂਰਣ ਹਨ।', close: 'ਪੂਰਾ ਵਿਸ਼ਲੇਸ਼ਣ ਐਪ ਵਿੱਚ ਹੈ।' },
  'en-IN': { open: 'The things that matter most in this document.', close: 'The full analysis is in the app.' },
};

const RUPEES = {
  'en-IN': (n) => `, about ${n} rupees`,
  'ta-IN': (n) => `, சுமார் ${n} ரூபாய்`,
  'te-IN': (n) => `, సుమారు ${n} రూపాయలు`,
  'kn-IN': (n) => `, ಸುಮಾರು ${n} ರೂಪಾಯಿ`,
  'gu-IN': (n) => `, લગભગ ${n} રૂપિયા`,
  'mr-IN': (n) => `, सुमारे ${n} रुपये`,
  'hi-IN': (n) => `, लगभग ${n} रुपये`,
  'bn-IN': (n) => `, প্রায় ${n} টাকা`,
  'ml-IN': (n) => `, ഏകദേശം ${n} രൂപ`,
  'od-IN': (n) => `, ପ୍ରାୟ ${n} ଟଙ୍କା`,
  'pa-IN': (n) => `, ਲਗਭਗ ${n} ਰੁਪਏ`,
};

// Said instead of a figure when nothing in the document carries one, so the
// recording never drops into another language mid-sentence.
const NO_MONEY = {
  'en-IN': 'No clause carried a rupee figure, so nothing is spoken as a number here.',
  'ta-IN': 'எந்தப் பிரிவிலும் ரூபாய் தொகை இல்லை, அதனால் எந்த எண்ணும் சொல்லப்படவில்லை.',
  'te-IN': 'ఏ నిబంధనలోనూ రూపాయల మొత్తం లేదు, అందువల్ల ఏ సంఖ్యా చెప్పబడలేదు.',
  'kn-IN': 'ಯಾವ ಷರತ್ತಿನಲ್ಲೂ ರೂಪಾಯಿ ಮೊತ್ತ ಇರಲಿಲ್ಲ, ಹಾಗಾಗಿ ಯಾವ ಸಂಖ್ಯೆಯನ್ನೂ ಹೇಳಲಾಗಿಲ್ಲ.',
  'gu-IN': 'કોઈ કલમમાં રૂપિયાની રકમ નહોતી, તેથી કોઈ આંકડો બોલવામાં આવ્યો નથી.',
  'mr-IN': 'कोणत्याही कलमात रुपयांची रक्कम नव्हती, म्हणून कोणताही आकडा बोलला गेला नाही.',
  'hi-IN': 'किसी धारा में रुपये की राशि दर्ज नहीं थी, इसलिए कोई आँकड़ा नहीं बोला गया।',
  'bn-IN': 'কোনো ধারায় টাকার পরিমাণ উল্লেখ করা হয়নি, তাই এখানে কোনো সংখ্যা বলা হয়নি।',
  'ml-IN': 'ഒരു വകുപ്പിലും രൂപയുടെ തുക രേഖപ്പെടുത്തിയിട്ടില്ല, അതിനാൽ ഇവിടെ ഒരു സംഖ്യയും പറഞ്ഞിട്ടില്ല.',
  'od-IN': 'କୌଣସି ଧାରାରେ ଟଙ୍କାର ପରିମାଣ ନାହିଁ, ତେଣୁ ଏଠାରେ କୌଣସି ସଂଖ୍ୟା କୁହାଯାଇ ନାହିଁ।',
  'pa-IN': 'ਕਿਸੇ ਧਾਰਾ ਵਿੱਚ ਰੁਪਏ ਦੀ ਰਕਮ ਦਰਜ ਨਹੀਂ ਸੀ, ਇਸ ਲਈ ਇੱਥੇ ਕੋਈ ਅੰਕੜਾ ਨਹੀਂ ਬੋਲਿਆ ਗਿਆ।',
};

const rupees = (amount, lang) => {
  const n = Math.round(Number(amount) || 0);
  if (!n) return '';
  const say = RUPEES[lang] || RUPEES['hi-IN'];
  return say(n.toLocaleString('en-IN'));
};

/** The language the findings were actually written in, by script, so the fixed
 * phrases never arrive in a different language from the sentences between them. */
function languageOfFindings(findings, fallback) {
  const text = (findings || []).map((f) => f?.why_it_costs || '').join(' ');
  let best = null;
  for (const code of Object.keys(PHRASES)) {
    const { fit } = scriptFit(text, code);
    if (!best || fit > best.fit) best = { code, fit };
  }
  return best && best.fit > 0.5 ? best.code : fallback;
}

/** The short script, built only from what is already on the page. */
export function composeSummary(analysis, findings, lang) {
  const byId = new Map((analysis?.clauses || []).map((c) => [c.id, c]));
  const known = (findings || [])
    .map((f) => ({ f, c: byId.get(f.clause_id) }))
    .filter((x) => x.c && x.f?.why_it_costs)
    .sort((a, b) => (b.c.exposure_inr || 0) - (a.c.exposure_inr || 0));

  const spoken = languageOfFindings(findings, lang);
  const phrases = PHRASES[spoken] || PHRASES[DEFAULT_LANGUAGE];
  const parts = [phrases.open];

  // Three is the number that fits in half a minute, and the ones that carry
  // money go first: a listener cares about what costs them, not about the
  // clause that merely assigns a duty.
  const withMoney = known.filter((x) => (x.c.exposure_inr || 0) > 0);
  const others = known.filter((x) => !((x.c.exposure_inr || 0) > 0));
  // Money clauses first. One on its own is too thin to be worth sending, so top
  // up to two with the next heaviest clauses that carry no figure.
  const picked = [...withMoney.slice(0, 3), ...(withMoney.length < 2 ? others.slice(0, 2 - withMoney.length) : [])];

  picked.forEach(({ f, c }, i) => {
    const sentence = String(f.why_it_costs)
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.।]+$/, '');
    // Only add the figure when the sentence does not already state one.
    const figure = /\d/.test(sentence) ? '' : rupees(c.exposure_inr, spoken);
    parts.push(`${i + 1}. ${sentence}${figure}.`);
  });

  if (!picked.length) {
    parts.push(
      NO_MONEY[spoken] || NO_MONEY['hi-IN']
    );
  }

  parts.push(phrases.close);

  let script = parts.join(' ');
  if (script.length > MAX_CHARS) script = `${script.slice(0, MAX_CHARS - 1)}…`;
  return script;
}

export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST the analysis and findings to this endpoint.');

  let body;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'body', 'Expected JSON with the analysis and the findings.');
  }

  const analysis = body?.analysis;
  if (!analysis?.clauses?.length) return fail(400, 'body', 'No clauses in the analysis.');
  const lang = isLanguage(body?.lang) ? body.lang : DEFAULT_LANGUAGE;

  const visitor = visitorId(req);
  const gate = await canModelCall(visitor);
  if (!gate.ok) return fail(429, gate.reason, gate.message);
  await recordModelCall(visitor);

  const script = composeSummary(analysis, body?.findings, lang);
  const spoken = languageOfFindings(body?.findings, lang);

  try {
    const audio = await speak({ text: script, language: spoken, speaker: languageFor(spoken).speaker });
    return json({ script, language: spoken, seconds_estimate: Math.round(script.length / 13), audio_base64: audio.toString('base64'), audio_mime: 'audio/mpeg' });
  } catch (err) {
    return sarvamFailure(err);
  }
}

// Classic Netlify entry point.
function toRequest(event) {
  const qs = event.rawQuery ? `?${event.rawQuery}` : '';
  const headers = new Headers();
  for (const [k, v] of Object.entries(event.headers || {})) headers.set(k, v);
  const init = { method: event.httpMethod, headers };
  if (event.body && !['GET', 'HEAD'].includes(event.httpMethod)) {
    init.body = event.isBase64Encoded ? Buffer.from(event.body, 'base64') : Buffer.from(event.body);
  }
  return new Request(`https://policy-decoder.local${event.path || '/'}${qs}`, init);
}

export async function handler(event) {
  const res = await run(toRequest(event));
  const buf = Buffer.from(await res.arrayBuffer());
  const headers = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { statusCode: res.status, headers, body: buf.toString('base64'), isBase64Encoded: true };
}
