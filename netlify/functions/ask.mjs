// Stage 7: the spoken follow-up. The visitor asks a question out loud, the
// answer comes back from the extracted clauses, cites the page it came from,
// and is spoken in the same language as the verdict.
//
// The answer is not allowed to drift: the model may only use the clauses it is
// given, must name the clause ids it used, and must say so when the document
// does not cover the question. Any answer naming a clause that does not exist,
// or a number that is not in the document or computed in code, is rejected.

import { chatJSON, transcribe, speak, translateText } from '../../lib/sarvam.mjs';
import { ANSWER_SCHEMA } from '../../lib/schema.mjs';
import { askMessages, allowedNumbers, inventedNumbers } from '../../lib/verdict.mjs';
import { embed, dictate } from '../../lib/sarvam.mjs';
import { languageFor, isLanguage, wrongScript, DEFAULT_LANGUAGE } from '../../lib/languages.mjs';
import { canAsk, recordAsk } from '../../lib/budget.mjs';
import { json, fail, sarvamFailure, visitorId } from '../../lib/http.mjs';

const MAX_AUDIO = 4 * 1024 * 1024;

function citations(analysis, ids) {
  const byId = new Map(analysis.clauses.map((c) => [c.id, c]));
  return ids
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((c) => ({ clause_id: c.id, number: c.number || '', title: c.title, page: c.page, type: c.type }));
}

// Letters, in any script this app speaks. Used to reject an answer that is only
// punctuation or a stub: one run came back as "..." which passed every other
// check and then had nothing to speak.
const LETTERS = /[\u0900-\u097F\u0980-\u09FF\u0A80-\u0AFF\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFFA-Za-z]/g;

// The model is told to name the clause ids it used, and it sometimes names them
// in the spoken sentence too: one Hindi answer ended "... the clause ids used
// are c6 and c5", which is exactly what a listener must not hear. A reader
// should hear the subject and the page, so a sentence carrying an internal id
// is dropped before the answer is spoken or shown.
const CLAUSE_ID = /(^|[^\p{L}\p{N}])[cC]\d{1,3}(?![\p{L}\p{N}])/u;

function dropClauseIds(text) {
  return String(text || '')
    .split(/(?<=[।.!?])\s+/u)
    .filter((sentence) => !CLAUSE_ID.test(sentence))
    .join(' ');
}

// Words that say nothing about the subject: they appear in every question and
// would match every clause.
const STOP = new Set(
  ('what happens if i leave before the after can could will would must should do does did the and for with that this ' +
    'there their they them then than my me you your about much many how who whom which when where why is are was were ' +
    'be been being of to in on at by from it its not no yes a an as or so but also any some all one two three first ' +
    'last end ends into out up down over under again more most other such only own same too very just tell told say says ' +
    'document clause thing anything something need needs want wants get gets got give gives').split(/\s+/)
);

function subjectWords(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOP.has(w))
  );
}

// The clause that shares the question's subject, by title and type only: the
// clause text mentions every topic in the document, so matching against it
// would point at the wrong clause.
function clauseFor(analysis, question) {
  const asked = subjectWords(question);
  if (!asked.size) return null;
  let best = null;
  let bestScore = 0;
  for (const c of analysis.clauses || []) {
    const words = subjectWords(`${c.title || ''} ${c.type || ''}`);
    let score = 0;
    for (const w of asked) {
      for (const v of words) {
        if (v === w || (w.length >= 5 && v.length >= 5 && v.slice(0, 5) === w.slice(0, 5))) {
          score += 1;
          break;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return bestScore >= 1 ? best : null;
}

function cleanAnswer(text) {
  const cleaned = dropClauseIds(
    String(text || '')
      .replace(/\s+/g, ' ')
      .replace(/[*_#`]/g, '')
      .trim()
  ).trim();
  const letters = (cleaned.match(LETTERS) || []).length;
  return letters >= 8 ? cleaned : '';
}

// Turning an answer into the reader's language, keeping every figure as computed.
// Used both when the model drifts and when it cannot answer in the language at
// all: a good answer in English is worth more to the reader than a refusal.
async function translateAnswer(text, lang) {
  const L = languageFor(lang);
  if (!text || L.code === 'en-IN') return '';
  try {
    // Sarvam Translate with auto-detected source: the answer may have come back
    // in Hindi, in English, or half in each, and the reader still needs it in
    // the language they picked.
    const moved = cleanAnswer(await translateText({ text, target: L.code, source: 'auto' }));
    return moved && !wrongScript(moved, lang) ? moved : '';
  } catch {
    return '';
  }
}


// Token Factory embeddings, used to choose the clauses worth sending. The
// follow-up used to send every clause; on a twenty-clause deed the two that
// answer the question are buried among eighteen that do not. Retrieval narrows
// the set, and any failure falls straight back to sending everything.
function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

async function clausesForQuestion(analysis, question, k = 8) {
  const clauses = analysis.clauses || [];
  if (clauses.length <= k) return clauses;
  const texts = [question, ...clauses.map((c) => `${c.title || ''}. ${(c.text || '').slice(0, 600)}`)];
  const vectors = await embed(texts);
  if (!vectors || vectors.length !== texts.length) return clauses;
  const ranked = clauses
    .map((c, i) => ({ c, score: cosine(vectors[0], vectors[i + 1]) }))
    .sort((a, b) => b.score - a.score);
  const top = ranked.slice(0, k).map((x) => x.c);
  // A clause whose title shares a word with the question is never dropped by a
  // similarity score: "lock-in" in the question and "Lock-in Period" in a title
  // is an exact match, and retrieval should not be able to lose it.
  const words = new Set(
    String(question || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
  );
  for (const c of clauses) {
    if (top.includes(c)) continue;
    const title = String(c.title || '').toLowerCase();
    for (const w of words) {
      if (title.includes(w)) {
        top.push(c);
        break;
      }
    }
  }
  return top.slice(0, k + 4);
}

export async function run(req) {
  if (req.method !== 'POST') return fail(405, 'method', 'POST a question to this endpoint.');

  const type = String(req.headers.get('content-type') || '');
  let analysis = null;
  let lang = DEFAULT_LANGUAGE;
  let question = '';
  let audio = null;
  let audioMime = 'audio/webm';

  if (type.startsWith('multipart/form-data')) {
    let form;
    try {
      form = await req.formData();
    } catch {
      return fail(400, 'upload', 'Could not read the recording.');
    }
    try {
      analysis = JSON.parse(String(form.get('analysis') || 'null'));
    } catch {
      return fail(400, 'body', 'The analysis was not valid JSON.');
    }
    lang = isLanguage(form.get('lang')) ? String(form.get('lang')) : DEFAULT_LANGUAGE;
    question = String(form.get('question') || '').trim();
    const file = form.get('audio');
    if (file && typeof file !== 'string') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength > MAX_AUDIO) return fail(413, 'too_large', 'Keep the question under about a minute.');
      audio = bytes;
      audioMime = file.type || 'audio/webm';
    }
  } else {
    let body;
    try {
      body = await req.json();
    } catch {
      return fail(400, 'body', 'Expected the analysis and a question as JSON.');
    }
    analysis = body?.analysis || null;
    lang = isLanguage(body?.lang) ? body.lang : DEFAULT_LANGUAGE;
    question = String(body?.question || '').trim();
  }

  if (!analysis?.clauses?.length) return fail(400, 'body', 'No clauses in the analysis.');
  if (!audio && !question) return fail(400, 'question', 'Ask a question, either as audio or as text.');

  const visitor = visitorId(req);
  const gate = await canAsk(visitor);
  if (!gate.ok) return fail(429, gate.reason, gate.message);

  try {
    // Speech in, text out.
    if (audio) {
      const t = await transcribe({ bytes: audio, mime: audioMime, language: lang });
      question = t.transcript;
      if (!question) {
        // Second ear. Sarvam Dictate writes finished text from speech with the
        // fillers removed, so a recording the recogniser hands back empty still
        // has one more chance before the reader is asked to repeat themselves.
        // Anything Dictate cannot do - a clip over its 30 second limit, an
        // outage - leaves the old refusal exactly as it was.
        try {
          const said = await dictate({ bytes: audio, mime: audioMime, language: lang });
          if (said.text) question = said.text;
        } catch {
          /* fall through to the refusal below */
        }
      }
      if (!question) {
        return fail(422, 'no_speech', 'That recording did not come through as words. Try again, or type the question.');
      }
    }

    const allowed = allowedNumbers(analysis);
    // Which clauses the model is allowed to read for this question.
    let scoped = analysis;
    try {
      const picked = await clausesForQuestion(analysis, question);
      if (picked.length >= 4 && picked.length < analysis.clauses.length) scoped = { ...analysis, clauses: picked };
    } catch {
      /* embeddings unavailable: send every clause, exactly as before */
    }
    let answer = '';
    let ids = [];
    let inDocument = true;
    let note = null;

    const ask = async (messages) =>
      chatJSON({ messages, schema: ANSWER_SCHEMA, name: 'policy_answer', maxTokens: 700, temperature: 0.2 });

    // A model that cannot answer sometimes repeats the question back. That is not
    // an answer, and it is worse than saying the document does not cover it.
    const asked = cleanAnswer(question).toLowerCase();

    const accept = (data) => {
      let text = cleanAnswer(data?.answer);
      if (text && asked && (text.toLowerCase() === asked || asked.includes(text.toLowerCase()))) text = '';
      const known = Array.isArray(data?.clause_ids) ? data.clause_ids.filter((id) => analysis.clauses.some((c) => c.id === id)) : [];
      const bad = inventedNumbers(text, allowed);
      const drifted = text ? wrongScript(text, lang) : false;
      return { text, known, bad, drifted, inDocument: data?.in_document !== false };
    };

    let result;
    try {
      result = accept((await ask(askMessages(scoped, question, lang))).data);
    } catch (err) {
      if (err?.code === 'credit_exhausted' || err?.code === 'auth' || err?.code === 'no_key') throw err;
      note = 'The model could not answer, so the question was left unanswered rather than guessed at.';
      result = { text: '', known: [], bad: [], inDocument: false };
    }

    // A question the document plainly answers sometimes comes back as "this
    // document does not cover it": asking about leaving before the lock-in ends
    // got that answer while the lock-in clause was sitting in the payload. When
    // a clause shares the question's subject, point at it and ask once more
    // before telling the reader the document is silent.
    if (!result.text && result.inDocument === false) {
      const match = clauseFor(analysis, question);
      if (match) {
        const pointed = await ask([
          ...askMessages(scoped, question, lang),
          {
            role: 'user',
            content:
              `The supplied clause titled "${match.title}" on page ${match.page} covers this question. ` +
              'Answer from it and set in_document to true.',
          },
        ]).catch(() => null);
        if (pointed) {
          const second = accept(pointed.data);
          if (second.text && !second.bad.length && !second.drifted && second.known.length) result = second;
        }
      }
    }

    if (result.text && (result.bad.length || result.drifted || !result.known.length) && result.inDocument) {
      const retry = await ask([
        ...askMessages(scoped, question, lang),
        { role: 'assistant', content: JSON.stringify({ answer: result.text, clause_ids: result.known, in_document: true }) },
        {
          role: 'user',
          content:
            'Rewrite the answer using only these numbers: ' + [...allowed].join(', ') +
            '. Name at least one clause_id from the supplied clauses. Do not calculate anything new. ' +
            `Write every letter in ${languageFor(lang).script} script, with no other Indian language mixed in. ` +
            `Write it in ${languageFor(lang).script} script, at most 90 words.`,
        },
      ]).catch(() => null);
      if (retry) {
        const second = accept(retry.data);
        // A second answer that is still in the wrong script is not an improvement:
        // it would be read aloud in a language the reader did not ask for.
        if (second.text && second.bad.length === 0 && second.known.length && !second.drifted) result = second;
      }
    }

    // Last resort before leaving a question unanswered: ask for the same answer
    // with no figures at all. The clause, its page and what it means are the
    // useful part; a rupee amount the document does not state is not, and an
    // empty answer to a question the document does answer is the worst outcome.
    if ((!result.text || result.bad.length) && result.inDocument !== false) {
      const bare = await ask([
        ...askMessages(scoped, question, lang),
        {
          role: 'user',
          content:
            'Answer again without stating any number, rupee amount or percentage. Describe what the clause requires ' +
            'and name at least one clause_id. Do not repeat the question back; answer it. ' +
            `Write every letter in ${languageFor(lang).script} script, at most 90 words.`,
        },
      ]).catch(() => null);
      if (bare) {
        const third = accept(bare.data);
        if (third.text && third.bad.length === 0 && third.known.length && !third.drifted) result = third;
      }
    }

    // The model sometimes answers a non-Latin question in English even when told
    // not to. Translating what it actually said is better than refusing a question
    // the document does answer, and it keeps every figure exactly as computed.
    if (result.text && result.drifted) {
      const moved = await translateAnswer(result.text, lang);
      if (moved) {
        result.text = moved;
        result.drifted = false;
      }
    }

    // If the model will not answer in the reader's language at all, get the answer
    // in English first and translate it. This is how a Kannada follow-up stops
    // being a refusal: the clause reasoning works in English, the language step is
    // the only part that fails, so the two are separated.
    if ((!result.text || result.bad.length || result.drifted) && result.inDocument !== false && languageFor(lang).code !== 'en-IN') {
      const english = await ask(askMessages(scoped, question, 'en-IN')).catch(() => null);
      if (english) {
        const plain = accept(english.data);
        if (plain.text && plain.bad.length === 0 && plain.known.length) {
          const moved = await translateAnswer(plain.text, lang);
          if (moved) {
            result = { text: moved, known: plain.known, bad: [], drifted: false, inDocument: plain.inDocument };
          }
        }
      }
    }

    // A spoken answer that runs long is not spoken, it is read out: one Hindi
    // answer to a single question about the lock-in clause listed every clause
    // in the document and cited all twelve. Ask once for the short version and
    // keep it only when it still answers with a real clause behind it.
    const wordCount = (text) => String(text || '').trim().split(/\s+/).filter(Boolean).length;
    if (result.text && wordCount(result.text) > 110) {
      const short = await ask([
        ...askMessages(scoped, question, lang),
        { role: 'assistant', content: JSON.stringify({ answer: result.text, clause_ids: result.known, in_document: true }) },
        {
          role: 'user',
          content:
            'Answer the same question again in at most 45 words. Keep only the part that answers it and drop the rest ' +
            'of the document. Name the clause you used, copy every figure exactly, and stay in the requested language ' +
            'and script.',
        },
      ]).catch(() => null);
      if (short) {
        const tight = accept(short.data);
        if (
          tight.text &&
          !tight.bad.length &&
          !tight.drifted &&
          tight.known.length &&
          wordCount(tight.text) < wordCount(result.text)
        ) {
          result = tight;
        }
      }
    }

    if (!result.text) {
      answer = languageFor(lang).code === 'en-IN'
        ? 'This document does not answer that question, so there is nothing here to quote for it.'
        : null;
      if (!answer) {
        // Say it in the reader's language rather than leaving a blank.
        const say = await chatJSON({
          messages: [
            {
              role: 'system',
              content:
                'Write one short sentence saying the document does not answer the question, in the requested language ' +
                'and script. No advice, no numbers.',
            },
            { role: 'user', content: JSON.stringify({ language: languageFor(lang).english, question }) },
          ],
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['sentence'],
            properties: { sentence: { type: 'string' } },
          },
          name: 'policy_answer_refusal',
          maxTokens: 200,
          temperature: 0.2,
        }).catch(() => null);
        answer = say?.data?.sentence ? cleanAnswer(say.data.sentence) : 'This document does not answer that question.';
      }
      ids = [];
      inDocument = false;
    } else {
      answer = result.text;
      ids = result.known;
      inDocument = result.inDocument && result.known.length > 0;
      if (result.bad.length) {
        note = `An answer using figures that are not in the document (${result.bad.join(', ')}) was rejected.`;
        answer = '';
        inDocument = false;
      }
    }

    await recordAsk(visitor);

    let audioOut = null;
    if (answer) {
      try {
        const spoken = await speak({ text: answer, language: lang, speaker: languageFor(lang).speaker });
        audioOut = spoken.toString('base64');
      } catch {
        note = note || 'The answer is written here but the voice could not be recorded.';
      }
    }

    return json({
      question,
      answer,
      in_document: inDocument,
      citations: citations(analysis, ids),
      language: lang,
      audio_base64: audioOut,
      audio_mime: 'audio/mpeg',
      note,
    });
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
