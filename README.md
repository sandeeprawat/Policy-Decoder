# FinePrint

**Live app: https://policy-decoder-psi.vercel.app** · **Demo: https://policy-decoder-psi.vercel.app/demo.mp4** (15 seconds, plays in the browser, no sign-in; the same clip is on Drive at https://drive.google.com/file/d/1M2u5_eQ60bAxTaLnlEZGwpAUNg69Ff1U/view) · **Walkthrough: https://policy-decoder-psi.vercel.app/demo-walkthrough.mp4** (1 minute 43: the problem, the solution, and the app working end to end, every frame from the deployed site, narrated by Bulbul and dubbed into Hindi by Sarvam Content Studio; the English narration is at /demo-walkthrough-en.mp4)

![A finished analysis: the spoken verdict, the clause pinned to its page, and what the tenancy costs](docs/screenshot.png)

You are about to sign a rental agreement or a loan paper. FinePrint reads it from your side of the table,
pins every clause that can cost you money to the page it is on, prices each one in rupees with the arithmetic shown,
and reads you a verdict in your language, then answers your questions about it out loud.

**Try it in a minute, as a judge would:** open the live link, click Enter on the login page (it prints its own
password), leave the document type on "Detect it for me", and press **Upload your document** on the worked rental
agreement. About twenty seconds later you get the verdict audio, the clause cards with page anchors, the dates you
cannot miss, and four questions to tap. Switch the language to தமிழ் and run it again to hear the same document in
Tamil. Nothing is mocked in that path: Document AI extracts, Sarvam 105B writes, Bulbul speaks.

### Sarvam products used in one run

| Product | What it does here |
| --- | --- |
| **Sarvam Document AI (Extract)** | Reads the uploaded PDF page by page and returns each clause as structured fields, with Sarvam's own page and bounding-box annotations so every clause keeps its page anchor. |
| **Sarvam 105B (`sarvam-105b`)** | Writes one plain-English finding per clause and the spoken verdict script, under a strict JSON schema so it cannot answer in prose or invent a field. It also answers the spoken follow-up question, using only the extracted clauses. |
| **`saaras:v4` (speech to text)** | Transcribes the reader's spoken question in the language they picked. |
| **Bulbul v4 Flash (`bulbul:v4-flash`)** | Speaks the verdict and the answer in Hindi, Tamil, Telugu, Marathi, Kannada, Gujarati or English. |
| **Sarvam Prism (`sarvam-prism`)** | Decides which kind of document an upload is - rental agreement, loan, insurance policy or job offer - as a choice with a calibrated probability instead of a parsed chat reply. It overrides the extractor only at 0.75 confidence or better, and the screen names the confidence when it does. |
| **Token Factory (`embeddinggemma-2`)** | Embeds the question and the clauses on the spoken follow-up so the model reads the eight that matter instead of all of them. A clause whose title shares a word with the question is always kept, and a failed embedding call sends every clause exactly as before. |
| **Mayura / Sarvam Translate (`mayura:v1`)** | The second path for the verdict and the follow-up when the model drifts out of the reader's language, and the composed summary in the chosen language. |
| **Sarvam Content Studio (dubbing)** | Makes the Hindi walkthrough the page links to. The walkthrough is a Bulbul-narrated screencast of the live site; `scripts/dub-walkthrough.mjs` sends that narration to a Content Studio dubbing job (en-IN to hi-IN, voice cloning), waits for the render and writes the dubbed MP4 to `public/demo-walkthrough.mp4`. The Hindi voice a judge hears is Content Studio's, and its export carries the "Dubbed by sarvam" mark. The English narration stays at `public/demo-walkthrough-en.mp4`. |
| **Sarvam Voice Agents (Samvaad)** | Runs FinePrint Reader, a companion inbound voice agent that answers one question per call about the sample rental agreement: two sentences at most, always naming the page, following the caller between Hindi and English, and never stating a rupee figure that is not in the document. `scripts/voice-agent-check.mjs` keeps it honest from code: it binds a test suite to the agent, runs two simulated calls (the deposit in Hindi, the notice period in English) and reads back Sarvam's graded result. |

Upload a rental agreement, a loan paper, a job offer or an insurance policy. FinePrint finds the clauses that
cost you money or tie your hands, pins every one of them to its page, prices each in rupees, flags what is unusual
for that kind of document, and reads you a thirty-second verdict in Hindi.

Built for the Sarvam Year-End Hackathon, Save More Money track.

Live: https://policy-decoder-psi.vercel.app (Vercel, current)
Earlier deployment, now frozen: https://guileless-starship-60be50.netlify.app (Netlify, refuses new deploys until its credits reset)


### Share the analysis, and the dates that matter

- **A share link.** One click turns the finished analysis into a link. Whoever opens it sees the same clauses, page
  anchors, rupee figures, verdict and audio without running the document again, so nothing is spent on opening it.
  The copy is stored once under a random id and served back through the app, so it only works through this
  deployment.
- **Dates you cannot miss.** Where the agreement states a notice period or a lock-in, the page works out the last
  day you can tell them for the date you pick. The arithmetic is done in code from the clause, never by the model.
- **Questions worth asking.** Four tappable questions chosen for the kind of document, for the reader who will not
  speak to a bot: what a deposit forfeiture really means, what leaving before the lock-in costs, and so on.

## What it does

Two situations, done properly:

- **A rental agreement, read from the tenant's side.** The deposit and how it comes back, the lock-in and what
  leaving early costs, the rent increase compounded across the term, the notice you must give, and which running
  costs are yours rather than the landlord's. The tenancy arithmetic is computed in code from the rent, deposit and
  term the agreement prints.
- **A loan agreement, read from the borrower's side.** The real annual cost of the credit once fees are inside it,
  against the rate the lender advertised: the EMI, the interest over the term, the processing fee, the charge for
  paying it off early, penal interest, and any insurance bundled into the loan. The effective rate is solved for in
  code by bisection, never asserted by the model.

Insurance policies and job offers still work through the same pipeline, but the findings, the money and the advice
are written for these two readers.

### Languages

The verdict and the headline findings are written and spoken in the language the reader picks. Only languages this
pipeline was measured on are offered: **Hindi, Tamil, Telugu, Marathi, Kannada, Gujarati and English**. Tamil is covered on
all three legs: the verdict script, the spoken summary that travels on WhatsApp, and the spoken follow-up question.
Telugu and Bengali are supported by Bulbul and by the chat model in principle, but in testing the script came back in
Devanagari or in English, so they are not offered rather than shipped broken. A script that drifts into the wrong
script is caught in code and rewritten, the same way an invented number is.

### Ask about the document, out loud

After the verdict, the reader can hold a button and ask a question in the same language. The answer is built only
from the extracted clauses, cites the page it came from, and is spoken back. If the clauses do not answer the
question, the app says so instead of reaching for general advice. An answer that names a clause that does not exist,
or uses a number the document did not print and the code did not compute, is rejected and retried.


1. You upload a PDF, or open the worked sample (the IRDAI-published Arogya Sanjeevani wording, eight pages of it).
2. Document AI (Sarvam Vision) reads the pages and returns every cost-bearing clause as structured fields.
3. Each clause gets a page number, a bounding box and a confidence score from Sarvam's own annotations. A clause
   with no page anchor is dropped, never displayed.
4. Code prices each clause in rupees against the sum insured and prints the formula on the card.
5. Sarvam 105B writes one plain-English line per clause and a Hindi verdict script.
6. A second pass compares clauses against each other for contradictions.
7. Bulbul v4 Flash speaks the verdict.

Click any finding and the document jumps to that page with the clause highlighted.

## Why the arithmetic is in code

A policyholder's question is "what will this cost me", and a language model is the wrong instrument for that.
Every rupee figure comes from `lib/money.mjs`:

- co-payment: `percent × sum insured`
- room rent cap: cap against an assumed metro room rate and stay length, with the associated-cost pro-rata
- sub-limit: cap against a reference bill for that treatment, printed in `REFERENCE_COSTS`
- deductible, fee, penalty: the stated amount
- waiting period and exclusion: the whole sum insured is at stake, labelled as a rejection risk

Every card shows the formula and every assumption behind it.

The model is then constrained twice. It is given the computed figures and the set of numbers the document itself
prints (`allowedNumbers`), and its output is rejected if it uses any other number, names an unknown clause, or
repeats one. A rejected script is retried once and then replaced by a script composed in code
(`fallbackVerdictHindi`), so the app never speaks a number nobody computed.

## Document types

Four taxonomies, one pipeline. `lib/taxonomy.mjs` holds what each document type is judged on, what counts as normal,
and the Hindi and English labels the UI uses.

| Type | Judged on | Priced from |
| --- | --- | --- |
| Health insurance | waiting period, room rent cap, co-pay, sub-limit, exclusion, claim conditions | sum insured |
| Loan | processing fee, prepayment penalty, penal interest, bundled insurance, collateral | loan amount and term |
| Rental agreement | security deposit, notice period, lock-in, escalation, maintenance, entry rights, brokerage | monthly rent |
| Job offer | bond or training cost, non-compete, notice period, probation, variable pay, clawback, IP | monthly pay |

A keyword classifier over the extracted clauses cross-checks the type the extractor returned and takes over when it
returns "other". `redFlags()` scores each clause type against a normal band (a deposit above two months, a non-compete
above six months, a processing fee above 2%) and returns the flags with their pages plus a 0-100 score.

Job offers split the total in two, because a non-compete is not cash you hand over: `total_every_claim_inr` is money
you pay, `total_income_at_risk_inr` is pay you cannot count on. The Hindi verdict names the cash items first.

`node scripts/test-taxonomy.mjs` runs all three new types through normalisation, pricing, red flags and the Hindi
fallback on synthetic extract results, and asserts the insurance sample's exposure per clause has not changed. It
makes no API calls.

## Stack

- Sarvam Document AI, Extract, `basic` mode, `sarvam-vision-v1`
- Sarvam 105B (`sarvam-105b`) on `/v2/chat/completions` with strict JSON-schema structured output
- Bulbul v4 Flash (`bulbul:v4-flash`), Hindi voice `ritu_hi_insurance`
- Netlify static hosting plus six functions, no build step, no database
- pdf.js in the browser for the page view and the highlight overlay

## Pipeline

| Stage | Endpoint | What happens |
| --- | --- | --- |
| 1 | `POST /api/analyze` | Checks size, page count and budget, then starts the Document AI Extract job |
| 2 | `GET /api/status?job=` | Polls the job; the browser drives this, so no request stays open |
| 3 | `GET /api/result?job=&sum=` | Fetches the result, attaches page anchors, prices every clause in code |
| 4 | `POST /api/verdict` | Sarvam 105B writes the findings and the Hindi script, then both are validated |
| 5 | `POST /api/contradictions` | Second pass over the same clause table |
| 6 | `POST /api/voice` | Bulbul speaks the script |

Each stage is one short request, so nothing depends on a long-lived function.

## Cost, and the limits that follow from it

Document AI bills per page: Parse Rs 0.50, Extract Rs 1.00 in basic mode. Chat and speech add about Rs 1.50 a run.
So a live run costs roughly Rs 1 per page plus Rs 1.50.

Because that is billed to a real account, the app enforces:

- `PAGE_CAP` (default 10) pages per document, with a message telling the user to upload the schedule and clause pages
- `VISITOR_RUNS_PER_DAY` (default 3) live runs and `VISITOR_ASKS_PER_DAY` (default 8) follow-up questions per visitor
  per day, tracked in a private Blob store so a serverless cold start cannot forget them
- a floor on the credit itself: live work pauses when the Sarvam balance reaches `CREDIT_FLOOR_INR` (default 100), so
  a rotating-IP drain cannot zero the account. There is no daily cap on the site as a whole, by the owner's choice.

The floor's number comes from the Sarvam API when it can be read, and otherwise from the deployment's own meter:
`CREDIT_BALANCE_INR` is the balance read off the Sarvam dashboard (Settings, Billing, "Credits Left") when the floor
was set, and every run since is subtracted from it. Sarvam documents the balance as a dashboard figure rather than a
published account endpoint, and it can lag a burst by up to a minute, which is why the meter exists as the fallback and
why an unreadable balance is never treated as zero. Any 402 from Sarvam is answered with the same paused message.

The sample itself is pre-computed and stored under `public/sample`, so it costs nothing and always plays.

## Run it locally

```bash
npm install
cp .env.example .env          # add SARVAM_API_KEY
node scripts/run-pipeline.mjs --pdf ../samples/arogya_specimen_excerpt.pdf --sum 500000
```

That runs the whole pipeline outside Netlify and rewrites the sample. To re-check wording or prompts without
paying Document AI again, reuse the stored Extract result:

```bash
node scripts/run-pipeline.mjs --from-raw fixtures/raw/last_results.json --sum 500000
node scripts/rebuild-sample.mjs
```

## Password on the deployment

The Vercel deployment sits behind one password: `middleware.js` runs before the filesystem and before any function,
so nothing runs and nothing is spent without it. An unauthenticated request gets a login card that prints the
username and password on the page and offers one button into the demo; HTTP basic auth is accepted as well, so
`curl -u user:pass` works for scripted checks. The three demo videos are the only paths that skip the gate.
The username and password are the `SITE_USER` and `SITE_PASSWORD` environment variables on the project; if either is
missing the gate stays open rather than breaking the site. The spend caps below still apply inside it, so the
password decides who gets in and the caps decide how much they can spend.

## Spend limits

A public link with a paid API behind it needs a cap that survives a serverless function forgetting everything
between calls. The ledger lives in a private Vercel Blob store (`policy-decoder-limits`, Mumbai), never in process
memory: each run writes one tiny marker blob whose name carries the page count, and the counts come from listing
those names. No read-modify-write, so two simultaneous visitors cannot lose an increment.

- 6 pages a document, from the page cap and the credit ceiling together.
- 3 live runs per visitor a day, keyed on a hash of the connecting IP.
- 15 live runs or ₹90 of estimated spend a day for the whole deployment, whichever comes first.
- The worked sample is static files and is never behind any of these, so a visitor who is over the limit still sees
  the full eight-page example, every clause anchored and the Hindi verdict recorded.
- The page states these numbers, and it reads them from `/api/config` at load, so the copy cannot drift from the
  deployment again.

The limiter is checked before the first paid call, so a refusal costs nothing. The one thing it cannot do is stop
two requests that arrive in the same instant from both passing the check; the overshoot is bounded by the daily
ceiling and the per-run cost.

## Deploy

The site is deployed by API, because Netlify's zip deploy publishes static files only. The working recipe:

1. Build the site zip from `public/`, plus `netlify.toml`.
2. `POST /sites/{site_id}/deploys` with `{files, functions}`, where each function entry carries `sha` and `runtime`.
3. `PUT /deploys/{id}/files/{path}` for each file.
4. Bundle each function with esbuild, zip it with its own `package.json` (`{"type":"module"}`), and
   `PUT /deploys/{id}/functions/{name}?runtime=js&invocation_mode=stream` with the ZIP as the body.
5. `POST /sites/{site_id}/deploys/{id}/restore` to publish.
6. `/api/*` is routed to `/.netlify/functions/:splat` by a redirect in `netlify.toml`.

Zip-deployed functions only get the classic `(event, context)` signature, so every function wraps its
web-standard handler in the adapter at the bottom of the file.

Environment variables on the site: `SARVAM_API_KEY`, `PAGE_CAP`, `CREDIT_FLOOR_INR`, `CREDIT_BALANCE_INR`.

### On Vercel

The same code also runs on Vercel, which is where the current deployment lives. Nothing in the stages changed;
three small pieces make the host swap:

- `api/<stage>.mjs` for each stage, each a three-line route file that imports the shared `run()` from the
  Netlify function module, so both hosts execute identical logic rather than a copy.
- `lib/vercel-adapter.mjs` translates Vercel's Node `(req, res)` call into the web-standard `Request`/`Response`
  the stages are written against, and passes the raw body through untouched so multipart uploads survive.
- `vercel.json` serves `public/` as the static output and gives each function 60 seconds.

`scripts/deploy-vercel.py` (in the workspace, not the repo) uploads the tracked files through the Vercel API,
creates the project, sets the same three environment variables and starts a production deployment.

## Verified versus rough

Verified on the live deployment: upload, Document AI job, page-anchored clauses, code-computed rupees, findings,
Hindi script, contradiction pass and speech, end to end in 22 seconds on a one-page document. The eight-page sample
was produced by the same code and checked in a browser: 31 of 31 clauses anchored, highlight lands on the right
clause, audio plays.

Rough, and known:

- The live path has only been proven on a one-page document. The ten-page path has not been run end to end.
- Extraction sometimes attaches a percentage to the neighbouring clause (the day-care row picked up 50% on the
  specimen). The verbatim clause text is always shown next to the finding so the reader can check.
- Clause typing is imperfect: pre- and post-hospitalisation windows come back as `sub_limit` when they are really
  coverage windows, so their exposure shows as zero.
- Reference costs for sub-limits are stated assumptions, not quotes.
- The Hindi script sometimes opens clumsily, and a rejected script falls back to a plainer code-composed one.
- Audio duration shows as 0:00 until it is played.
- Contradiction detection is deliberately conservative; it now drops pairs that talk about different subjects.

## Layout

```
lib/sarvam.mjs        API client for Document AI, chat and speech
lib/schema.mjs        the extraction schema and the model response schemas
lib/normalize.mjs     annotations to page-anchored clauses
lib/money.mjs         every rupee figure, and the formulas shown to the user
lib/verdict.mjs       prompts, number guards, code-composed fallbacks
lib/budget.mjs        page cap, visitor cooldown, global spend ceiling
netlify/functions/    the six stages
public/               the app, plus the worked sample and its audio
scripts/              pipeline runner, sample rebuilder
```

## Sample source

Arogya Sanjeevani, Niva Bupa Health Insurance Co. Ltd., the IRDAI standard wording, published by the Insurance
Regulatory and Development Authority of India. The sample uses pages 1, 2, 3, 5, 6, 11, 12 and 15 of the 26-page
document. No personal document is used anywhere in this project.

## WhatsApp

Two things, and it matters which is which.

**Real:** a finished analysis can be sent to WhatsApp in one tap, and it carries a short spoken summary as a voice
note. The summary is composed in code from the findings that survived the verdict stage, so every sentence in it is a
sentence already on screen and every figure is one the code computed: it cannot drift from the clauses, and it names
the two or three that carry money rather than reading the document. It runs about 20 to 35 seconds and is spoken in
the language the run was done in, Hindi included. It is recorded through the same speech endpoint and counted against
the same per-visitor allowance, so it cannot be used as free text-to-speech.

The page makes the share link, then opens WhatsApp with a message naming the document, the biggest cost-bearing clause with its page and rupee figure, and the link. The
link arrives with a title and description, because the page carries social preview tags.

**Real, but not connected:** `netlify/functions/whatsapp.mjs` is a genuine Cloud API webhook. The GET side is Meta's
verification handshake and it only answers when `WHATSAPP_VERIFY_TOKEN` matches. The POST side parses a real payload
(`entry -> changes -> value -> messages`) for text, document and voice messages, and replies through
`graph.facebook.com` when `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_ID` are set. Without them it returns the exact JSON body
it would have sent, marked `simulated`. `node scripts/test-whatsapp.mjs` runs the handshake and three message types
against it; all five checks pass.

**Not real:** there is no WhatsApp number. Nothing here has been through Meta's business verification, so no message
reaches a phone, and the page at `/whatsapp.html` says so on screen before it shows anything.

To make it real, someone with the business has to supply: a Meta Business account with the app in Live mode, a
verified business (registration documents, a business website or email on the same domain), a dedicated phone number
that is not already on WhatsApp, a permanent system-user token, an approved message template if the bot ever opens the
conversation rather than replying, and the webhook pointed at `/api/whatsapp` with the verify token set. Media
downloads (the document someone forwards) need the media endpoint plus a signed URL, which the current code
acknowledges but does not yet fetch.

## Where this code lives

Vercel builds production from **gitlab.com/sandeeprawat-pd/policy-decoder**, branch `main`.
**github.com/sandeeprawat/Policy-Decoder** is a mirror of the same `main`, kept current because the
hackathon leaderboard reads public GitHub repos. Both heads are the same commit.
