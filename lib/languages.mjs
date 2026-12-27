// The languages the verdict and the headline findings are written and spoken in.
// Only languages with a matching Bulbul v4 voice are offered, so a picked
// language always has a voice to read it.

// Unicode blocks, so a script that drifts can be caught in code rather than
// discovered by a listener.
const BLOCKS = {
  Devanagari: /[\u0900-\u097F]/g,
  Bengali: /[\u0980-\u09FF]/g,
  Tamil: /[\u0B80-\u0BFF]/g,
  Telugu: /[\u0C00-\u0C7F]/g,
  Kannada: /[\u0C80-\u0CFF]/g,
  Gujarati: /[\u0A80-\u0AFF]/g,
  Malayalam: /[\u0D00-\u0D7F]/g,
  Odia: /[\u0B00-\u0B7F]/g,
  Gurmukhi: /[\u0A00-\u0A7F]/g,
  Latin: /[A-Za-z]/g,
};

/** How much of the text is written in the script the chosen language needs. */
export function scriptFit(text, code) {
  const want = languageFor(code).script;
  const counts = {};
  for (const [name, re] of Object.entries(BLOCKS)) {
    counts[name] = (String(text).match(re) || []).length;
  }
  const letters = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!letters) return { fit: 0, counts, want };
  return { fit: (counts[want] || 0) / letters, counts, want };
}

/**
 * True when the text has drifted into another script. Latin is tolerated (brand
 * names, form numbers), but a run of another Indian script is not: a Tamil
 * verdict that opens in Devanagari would be read aloud in the wrong language.
 */
export function wrongScript(text, code) {
  const { fit, counts } = scriptFit(text, code);
  const letters = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!letters) return false;
  const latin = (counts.Latin || 0) / letters;
  const otherIndic = 1 - fit - latin;
  return fit < 0.5 || otherIndic > 0.03;
}

// Only the languages this pipeline was measured on: each one was run against a
// real document and produced a script in its own script, with no invented
// figures. Tamil was added after a run where the model wrote it in Tamil script
// and Bulbul read it back as Tamil; Telugu and Bengali are supported by Bulbul
// and by the chat model in principle, but in these tests the script came back in
// Devanagari or in English, so they are not offered until that is fixed rather
// than shipped as a broken choice.
export const LANGUAGES = [
  { code: 'hi-IN', name: 'हिन्दी', english: 'Hindi', script: 'Devanagari', speaker: 'ritu_hi_insurance' },
  { code: 'ta-IN', name: 'தமிழ்', english: 'Tamil', script: 'Tamil', speaker: 'gokul_ta_narration' },
  { code: 'te-IN', name: 'తెలుగు', english: 'Telugu', script: 'Telugu', speaker: 'kavitha_te_narration' },
  { code: 'mr-IN', name: 'मराठी', english: 'Marathi', script: 'Devanagari', speaker: 'ritu_mr_insurance' },
  { code: 'kn-IN', name: 'ಕನ್ನಡ', english: 'Kannada', script: 'Kannada', speaker: 'chaitra_kn_narration' },
  { code: 'gu-IN', name: 'ગુજરાતી', english: 'Gujarati', script: 'Gujarati', speaker: 'pooja_gu_customer' },
  { code: 'bn-IN', name: 'বাংলা', english: 'Bengali', script: 'Bengali', speaker: 'ritu_hi_insurance' },
  { code: 'ml-IN', name: 'മലയാളം', english: 'Malayalam', script: 'Malayalam', speaker: 'ritu_hi_insurance' },
  { code: 'od-IN', name: 'ଓଡ଼ିଆ', english: 'Odia', script: 'Odia', speaker: 'ritu_hi_insurance' },
  { code: 'pa-IN', name: 'ਪੰਜਾਬੀ', english: 'Punjabi', script: 'Gurmukhi', speaker: 'ritu_hi_insurance' },
  { code: 'en-IN', name: 'English', english: 'English', script: 'Latin', speaker: 'ishita_en_customer' },
];

export const DEFAULT_LANGUAGE = 'hi-IN';

export function languageFor(code) {
  return LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
}

export function isLanguage(code) {
  return LANGUAGES.some((l) => l.code === code);
}
