// Stage 4: the language model writes the plain-English reasons and the Hindi
// script. Two calls, so the script always has its own token budget. Output is
// checked: an unknown clause id or an invented number is rejected, retried
// once, then replaced by a code-composed script.

import { nextStep } from './next-step.mjs';
import { chatJSON, translateText, transliterate } from '../../lib/sarvam.mjs';
import { FINDINGS_SCHEMA, SCRIPT_SCHEMA } from '../../lib/schema.mjs';
import {
  findingsMessages,
  scriptMessages,
  allowedNumbers,
  inventedNumbers,
  keepKnownClauses,
  fillMissingFindings,
  fallbackVerdict,
} from '../../lib/verdict.mjs';
import { languageFor, isLanguage, wrongScript, DEFAULT_LANGUAGE } from '../../lib/languages.mjs';
import { canModelCall, recordModelCall } from '../../lib/budget.mjs';
import { voiceToken } from '../../lib/voice-token.mjs';
import { json, fail, sarvamFailure, visitorId } from '../../lib/http.mjs';


/** The party named in the document, written in the script the verdict is read in. */
async function localParty(analysis, lang) {
  const name = analysis?.document?.insurer_or_lender;
  if (!name || lang === 'en-IN') return null;
  if (!/[A-Za-z]/.test(name)) return null;
  try {
    return (await transliterate({ text: name, target: lang })) || null;
  } catch {
    return null;
  }
}

export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST the analysis to this endpoint.');
  let body;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'body', 'Expected the analysis as JSON.');
  }
  const analysis = body?.analysis || body;
  const lang = isLanguage(body?.lang) ? body.lang : DEFAULT_LANGUAGE;
  if (!analysis?.clauses?.length) return fail(400, 'body', 'No clauses in the analysis.');

  // The Cowork "what to do next" note rides on this endpoint rather than a
  // thirteenth function: the deployment is on a plan that allows twelve.
  if (body?.next) return nextStep({ analysis, lang, req });

  const visitor = visitorId(req);
  const gate = await canModelCall(visitor);
  if (!gate.ok) return fail(429, gate.reason, gate.message);
  await recordModelCall(visitor);

  const allowed = allowedNumbers(analysis);

  try {
    // Findings.
    let findings = [];
    try {
      const f = await chatJSON({
        messages: findingsMessages(analysis, lang),
        schema: FINDINGS_SCHEMA,
        name: 'policy_findings',
        // Malayalam and Bengali cost far more tokens per sentence than Hindi,
        // and a findings call cut off mid-JSON loses every card.
        maxTokens: 3200,
        attempts: 2,
      });
      findings = keepKnownClauses(f.data?.findings, analysis, allowed);
    } catch (err) {
      if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') throw err;
    }

    // Every shortlisted clause gets a card, from the model or from code.
    findings = fillMissingFindings(findings, analysis.clauses.slice(0, 8), allowed);

    // Script.
    let verdict = '';
    let note = null;
    try {
      const s = await chatJSON({
        messages: scriptMessages(analysis, lang),
        schema: SCRIPT_SCHEMA,
        name: 'policy_script',
        // Tamil and Kannada cost more tokens per sentence than Hindi, and a
        // script cut off at the old 900 came back as unparseable JSON, which
        // dropped the verdict to the English fallback.
        maxTokens: 1600,
        temperature: 0.4,
      });
      verdict = String(s.data?.verdict_hi || '').replace(/\b(\w+)\s+\1\b/gi, '$1').replace(/\s+/g, ' ').trim();
      // A script that drifted is as wrong as an invented number: it would be
      // read aloud in a language the reader did not pick.
      // A live Bengali run read "c4" aloud: the model named an internal clause
      // id, which the reader must never hear. Treated as a failed script.
      if (verdict && /\bc\d+\b/i.test(verdict)) {
        note = 'The script read an internal clause id aloud, so it was rewritten.';
        verdict = '';
      }
      if (verdict && wrongScript(verdict, lang)) {
        note = 'The script came back in the wrong script, so it was rewritten.';
        verdict = '';
      }
      let bad = inventedNumbers(verdict, allowed);
      if (bad.length || !verdict) {
        const retry = await chatJSON({
          messages: [
            ...scriptMessages(analysis, lang),
            { role: 'assistant', content: JSON.stringify({ verdict_hi: verdict }) },
            {
              role: 'user',
              content:
                `Your verdict_hi used numbers that are not in allowed_numbers: ${bad.join(', ')}. ` +
                'Rewrite it using only these numbers: ' +
                [...allowed].join(', ') +
                '. Do not calculate anything new. Keep it 60 to 110 words' +
                ` in ${languageFor(lang).english}, written in ${languageFor(lang).script} script.`,
            },
          ],
          schema: SCRIPT_SCHEMA,
          name: 'policy_script',
          maxTokens: 1600,
          temperature: 0.3,
        });
        const retryText = String(retry.data?.verdict_hi || '').trim();
        const retryBad = inventedNumbers(retryText, allowed);
        if (retryText && retryBad.length === 0) {
          verdict = retryText;
        } else {
          note = `The model's spoken script used figures that are not in the document (${bad.join(', ')}), so the verdict was composed from the computed figures instead.`;
          verdict = '';
        }
      }
    } catch (err) {
      if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') throw err;
      note = `The spoken script could not be generated (${err?.message || 'model error'}), so the verdict was composed from the computed figures instead.`;
    }

    // Some languages the model will not write on its own: Odia came back as a
    // description of the task, Bengali drifted into Devanagari. Sarvam Translate
    // is the reliable second path: an English draft goes in, the same verdict
    // comes back in the reader's script with the figures untouched and the
    // rupee word in that language.
    if (!verdict && lang !== 'en-IN') {
      try {
        const en = await chatJSON({
          messages: scriptMessages(analysis, 'en-IN'),
          schema: SCRIPT_SCHEMA,
          name: 'policy_script',
          maxTokens: 1600,
          temperature: 0.35,
        });
        const draft = String(en.data?.verdict_hi || '').replace(/\b(\w+)\s+\1\b/gi, '$1').replace(/\s+/g, ' ').trim();
        if (draft && !inventedNumbers(draft, allowed).length) {
          const translated = await translateText({ text: draft, target: lang, source: /[A-Za-z]/.test(draft) ? 'en-IN' : 'auto' });
          const badT = inventedNumbers(translated, allowed);
          if (translated && !wrongScript(translated, lang) && !badT.length) {
            return json({
              findings,
              verdict_hi: translated,
              language: lang,
              source: 'translated',
              note: 'The verdict was written in English and translated by Sarvam Translate, because the model would not write this language cleanly on its own.',
              party_local: await localParty(analysis, lang),
              voice_token: voiceToken(translated, lang),
            });
          }
        }
      } catch (err) {
        if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') throw err;
      }
    }

    if (!verdict) {
      let composed = fallbackVerdict(analysis, lang);
      // The code-composed script is written in Hindi or English. A Tamil reader
      // on a 46-clause loan got English that way; translate the composed script
      // too, so the fallback is still in the language they picked.
      if (lang !== 'en-IN') {
        try {
          const moved = await translateText({ text: composed, target: lang, source: 'auto' });
          if (moved && !wrongScript(moved, lang) && !inventedNumbers(moved, allowed).length) composed = moved;
        } catch {
          /* the composed script still says the numbers, in English */
        }
      }
      return json({ findings, verdict_hi: composed, language: lang, source: 'fallback', note, party_local: await localParty(analysis, lang), voice_token: voiceToken(composed, lang) });
    }
    return json({ findings, verdict_hi: verdict, language: lang, source: 'model', note, party_local: await localParty(analysis, lang), voice_token: voiceToken(verdict, lang) });
  } catch (err) {
    return sarvamFailure(err);
  }
};

// Classic Netlify function entry point. Zip-deployed functions use the
// (event, context) signature, so the web-standard handler above is wrapped.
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
