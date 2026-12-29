# Final submission, ready to paste

Everything the final submission form and the Discord post will ask for, in the words to
send. Keep the numbers and links as they are here and they will stay true.

## One line

FinePrint reads a rental agreement or a loan paper from the reader's side of the
table, pins every clause that can cost them money to the page it is on, prices it in
rupees with the arithmetic shown, and reads the verdict aloud in their language.

## The short paragraph

Most people sign a rental agreement or a loan paper without reading it, because reading
it does not tell them what it costs. FinePrint does the reading and the arithmetic:
Sarvam Document AI extracts every clause with its page anchor, the rupee exposure is
computed in code rather than guessed by a model, Sarvam 105B writes the plain-language
finding for each clause and the spoken verdict, and Bulbul reads that verdict in the
reader's language. The reader can then ask questions out loud and get answers that cite
the page they came from, and a Sarvam Cowork agent writes the short note on what to do
about the clauses that were found. Two situations are done properly, tenant and borrower, because
those are the two documents where a missed clause costs a month's pay.

## Details a form will ask for

- Project: FinePrint
- Track: Save More Money
- Team: solo, Sandeep Rawat
- Live app: https://policy-decoder-psi.vercel.app
- Code: https://github.com/sandeeprawat/Policy-Decoder
- Walkthrough: https://policy-decoder-psi.vercel.app/demo-walkthrough.mp4 (1 minute 43, the problem, the solution and the app working end to end, every frame captured from the live FinePrint site: hero, Hindi clause findings, tenancy arithmetic, notice dates, a typed Hindi question with its page-cited answer, the Cowork note, the same tenancy in Bengali. Narrated by Bulbul in English and dubbed into Hindi by Sarvam Content Studio; the English narration is at https://policy-decoder-psi.vercel.app/demo-walkthrough-en.mp4)
- Demo: https://policy-decoder-psi.vercel.app/demo.mp4 (15 seconds, no sign-in; the same clip on Drive: https://drive.google.com/file/d/1M2u5_eQ60bAxTaLnlEZGwpAUNg69Ff1U/view)
- Sarvam products used, all eleven on the hackathon's list: Document AI (extraction and OCR), Sarvam 105B (findings, verdict, answers), Saaras (the spoken question), Bulbul (the spoken verdict and answer), Mayura / Sarvam Translate (language repair and the summary), Sarvam Prism (document-type decision), Token Factory with EmbeddingGemma 2 (clause retrieval for the follow-up), Dictate (second ear when the recogniser returns nothing), Content Studio (the Hindi dub of the walkthrough), Cowork (the what-to-do-next note), Voice Agents (FinePrint Reader, the companion phone agent, plus the graded test the repo runs). Language Identification and Transliteration are used inside the pipeline as well.
- Indian languages, each run end to end through the pipeline and each recorded in the free
  worked sample so a reviewer can hear it without spending a live run: Hindi, Bengali, Tamil,
  Telugu, Marathi, Kannada, Gujarati, Malayalam, Odia, Punjabi. English is also offered.
  Assamese is not offered because Bulbul does not speak it on this key.

## How a judge should try it, in one minute

1. Open the live link. The login page prints its own username and password, so click
   Enter the demo.
2. Leave the document type on "Detect it for me" and press "See a rental agreement
   worked" for the free stored sample, or upload your own PDF for a live run.
3. Read the verdict card, the clause cards with page anchors, the dates you cannot miss,
   and tap one of the four suggested questions.
4. Switch the verdict language: the worked sample answers in that language immediately,
   verdict and audio, with no live run spent.

## What is real and what is not, said plainly

- Real: extraction, pricing, findings, verdict, speech, the follow-up questions, the
  share links. Every rupee figure is computed in code and every finding cites a page.
- Not connected: the WhatsApp Cloud API path. The app builds the message and a real
  webhook is written and tested, but no Meta app is connected, so sending to WhatsApp
  opens WhatsApp with the text ready rather than delivering through the API. The
  `/whatsapp.html` page says so on the page, and so does the README.
- Not connected: nothing else. No mocked analysis, no canned findings.
- Worth knowing: FinePrint Reader, the Voice Agents piece, is a companion phone agent
  that answers about a sample rental agreement, not a document a visitor uploads; the
  web app's uploads do not flow into Samvaad. The Cowork note and the voice agent are
  both optional in the page's path, so the app works exactly as before without them.

## Limits, so nobody mistakes a cap for a bug

Live runs call paid APIs, so each visitor gets 3 live runs and 8 questions a day, and live
work pauses by itself if the Sarvam credit behind the demo falls below 100 rupees. The
worked samples cost nothing and always open. A pause is shown on the page as a pause, not
as an error.

## Discord post, if it is wanted

> FinePrint, Save More Money track. Upload a rental agreement or a loan paper and it
> pins every clause that can cost you money to its page, prices it in rupees with the
> arithmetic shown, and reads you the verdict in Hindi, Bengali, Tamil, Telugu, Marathi,
> Kannada, Gujarati, Malayalam, Odia or Punjabi. Document AI extracts, Sarvam 105B writes,
> Bulbul speaks, Saaras hears your follow-up question, a Cowork agent says what to do next,
> and the walkthrough on the page is dubbed into Hindi by Content Studio. Live:
> https://policy-decoder-psi.vercel.app Code:
> https://github.com/sandeeprawat/Policy-Decoder Walkthrough:
> https://policy-decoder-psi.vercel.app/demo-walkthrough.mp4
