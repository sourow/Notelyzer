# How Gemini Live can ask the laptop for evidence

**Proposed hackathon implementation · 12 December 2026**

A student on PDF page 6 asks about a circled equation. Gemini Live interprets the page, mark and speech and gives the complete explanation. The browser streams Gemini’s transcript directly into chat. When the student follows up with “Where did we learn that?”, ordinary laptop code can search the open PDF and return up to two verified excerpts with page numbers. Gemini decides whether either passage supports the answer. [Hybrid tutor proposal](HYBRID_TUTOR.md) · [Workspace architecture](AI_Study_Workspace_Project_Architecture.md)

The first change is independent of retrieval. A typed or Explain question that starts a microphone-off connection can send its target twice. Combine its question and workspace snapshot in one turn. The optional 1.2B model has one later task, copying a term the tutor explicitly named. Ordinary questions never wait for local inference. [Question dispatch](../demo/frontend/assets/js/voice-controls.js) · [Transcript rendering](../demo/frontend/assets/js/tutor-chat.js)

## Implementation status · 16 December 2026

The first-question deduplication, local term helper, SQLite storage, passage-search API, browser tool-call handling, cancellation, and citation rendering are now implemented. The browser freezes each question’s document/page/revision/selection/mark reference and rejects stale work. New uploads store source bytes in 1 MiB SQLite chunks with SHA-256 hashes; legacy `pages.json` documents are migrated lazily or through `backend/scripts/migrate_uploads_to_sqlite.py`.

Current verification: **110 backend tests and 43 frontend tests pass**, plus two real Chromium scenarios. Real Ollama returns `distributive property` for a named example and `null` for abstention. The frozen local-model benchmark is 80.77% overall accuracy and 100% abstentions. The remaining external acceptance step is a real constrained Gemini tool call and deployed HTTPS verification.

The sections below retain the detailed design and acceptance plan for the implemented architecture.

## What the demo already gives us

| Existing behavior | Consequence for this plan |
|---|---|
| Uploading a PDF produces `pages.json` with 1-based `page`, `text` and `has_text` for every page. A photo has one page with empty text. Closing the reader clears browser state and leaves the upload on disk. | Read the open upload's existing sidecar. An earlier text page can be found without re-uploading or re-parsing the PDF. A closed document on disk is never a reason to continue a lookup. [Document storage](../demo/backend/service/document_service.py) · [Upload and file routes](../demo/backend/controller/documents_controller.py) |
| On connection and page changes, `sharePage()` sends the page image and `viewer.pageContext`. The latter contains the filename and up to 16,000 characters each from the previous, current and next pages. A selection or mark adds its own evidence. | Gemini already has a fast path for “Explain this circled step.” Keep the image path for diagrams and handwriting. Look up a source when the question needs a passage beyond that evidence. [Viewer](../demo/frontend/assets/js/document-viewer.js) · [Page and mark sharing](../demo/frontend/assets/js/voice-controls.js) · [Watcher specification](DOCUMENT_WATCHER_SPEC.md) |
| FastAPI issues a one-use credential for `models/gemini-3.8-live`, with audio output and tutor transcription. The browser opens the constrained WebSocket directly. It currently handles setup, errors and `serverContent`. | Declare the function when issuing the credential. Teach the browser to handle top-level tool calls, cancellations and usage metadata. Google's documentation lists synchronous function calling for this model. The team's actual key, constrained token and raw WebSocket still need a live test together. [Token issuer](../demo/backend/controller/voice_controller.py) · [Socket client](../demo/frontend/assets/js/live-session.js) · [Google model capabilities](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-live) |
| A typed question or either Explain action can open Live with the microphone off. Passive page, selection and mark updates send `turnComplete: false`. The microphone sends PCM audio and the demo only requests an output transcript. | Prove the first lookup with typed input. Keep drawing and highlighting silent. Gemini can form a search query from speech itself. The remaining voice problem is identifying which page and mark the student meant. [Question dispatch](../demo/frontend/assets/js/voice-controls.js) · [Chat](../demo/frontend/assets/js/tutor-chat.js) |
| The browser chat uses one current answer element. Live questions bypass the HTTP tutor's OpenRouter history and `/api/usage`. | Give each source-eligible question its own local turn record and answer element. Capture Live timings and usage on its socket. [Chat rendering](../demo/frontend/assets/js/tutor-chat.js) · [Legacy HTTP tutor](../demo/backend/controller/tutor_controller.py) |

The six-page upload fixture retained the page 2 sentence used below at offsets `[0, 61)`, even though the text window on page 6 contained only pages 5 and 6. A blank page reported `has_text: false`. This establishes that the source survives extraction and can be searched outside the watcher’s current window. [Document storage](../demo/backend/service/document_service.py) · [Viewer context](../demo/frontend/assets/js/document-viewer.js)

## The first question on a microphone-off connection

Today `getSession()` calls `sharePage()` on readiness. That sends the full page and the watcher’s selection or mark. Independently, `chat.sendQuestion` captures the target before awaiting readiness and sends it with the question. A mock connection through this code recorded two dedicated copies of an 800-character selection for one fresh **Explain selection**, and two copies of the same crop for one fresh **Explain mark**. [Page and question dispatch](../demo/frontend/assets/js/voice-controls.js)

1. At submission, capture the question, the target’s exact selected text or mark description and encoded crop, and the current document, page and socket identity. This preserves what the student pointed at even if they draw again before the connection is ready.
2. When that question opens a microphone-off socket, use its completed turn as the initial page snapshot. Send one `sendParts(parts, true)` containing the filename, page number and count, the existing `viewer.pageContext` with its neighboring pages, the original-quality full-page image, any current watcher evidence, the explicit target and one question. A typed question with no target still receives the full snapshot. Retain the watcher’s existing image dimensions, encoding and quality. [Viewer](../demo/frontend/assets/js/document-viewer.js) · [Watcher image encoder](../demo/frontend/assets/js/watcher.js)
3. Include an identical target once. Compare selection text exactly. For marks, compare the page, tool, bounds, text under the mark and actual image type and bytes. Identical bounds can contain different ink. If the target differs from the ready-time snapshot, label both and identify the click-time evidence as the question’s target. Preserve unrelated marks or selections. Record the ready-time selection as shared so a pending selection notification cannot repeat it. The selected words inside the page text and the ink visible in the full-page image are part of the workspace and stay there.
4. Apply the merge only to the question that opened the socket. A microphone-first connection needs its passive initial snapshot before the student speaks. Later page, mark and selection changes remain silent (`turnComplete: false`), and subsequent questions use their own targets. On reconnect, initialize the new socket from the current page. Recheck the bound socket, document and page after waiting. A closed document or page change retires the stale question. [Socket send semantics](../demo/frontend/assets/js/live-session.js) · [Document lifecycle](../demo/frontend/assets/js/app.js)

## The student interaction

| Student action | Expected tutor behavior |
|---|---|
| Circles `3(x + 2) = 3x + 2` and taps **Explain mark** | Gemini explains the distributive property, why the 3 multiplies both terms and why the second term becomes 6. Chat displays the explanation as Gemini speaks. |
| Asks “Where did we learn that?” | Gemini requests an earlier-page search. An available term such as `distributive property` can supplement its query. If the page 2 passage supports the answer, Gemini cites it and explains the connection. If both excerpts are irrelevant, Gemini says so. |
| Asks “Which page gives this formula?” on a scanned worksheet | If other pages have embedded text, search those. If the eligible pages have no searchable text, tell Gemini that. It can explain the visible crop or ask the student to open the likely page. |
| Asks about last week's other PDF, or the mark itself is illegible | Explain the limit of the open document, or ask which symbol the student meant. A matching sentence elsewhere cannot establish what the student wrote in the crop. |

```mermaid
sequenceDiagram
    actor Student
    participant B as Browser workspace
    participant G as Gemini Live
    participant A as Laptop FastAPI
    Student->>B: Ask where the rule appeared
    B->>G: Source question with its workspace reference
    G-->>B: Tool call with query, scope, reference and ID
    B->>A: Search the bound PDF, with an accepted term if available
    A->>A: Rank and verify exact text, offsets and pages
    A-->>B: Up to two excerpts or an explicit status
    B->>G: Tool response on the original socket and call ID
    G-->>B: Explain using supporting evidence or acknowledge the gap
    B-->>Student: Play audio and stream the transcript
```

The browser initiates both connections. FastAPI reads the open upload on the showcase laptop. Gemini receives the usual Live context and the verified excerpts returned by the function. The hosted Render backend’s loopback address refers to the Render machine. [Demo run instructions](../demo/README.md) · [Google’s Live tool workflow](https://ai.google.dev/gemini-api/docs/live-tools)

## The local model’s one task

Use the **LoRA-merged LiquidAI LFM2.5-1.2B-Instruct, Q4_K_M GGUF** on the i5-1235U laptop with roughly 16 GB RAM. Start the optional job only after an uninterrupted Gemini answer completes. Give the model an excerpt of at most **320 Unicode characters** of the tutor’s output transcript. Ask it to copy **one explicitly named term of one to five words**, or return an empty result. The merged model is stored in Ollama as `study-evidence:latest`. [Model instructions](<../AI Model (Fine tuned) for Notelyzer/instructions.md>) · [Live transcript fields consumed by chat](../frontend/assets/js/tutor-chat.js)

For “The distributive property means the 3 multiplies each term,” accept `distributive property`. The app checks that the returned term is a contiguous, whole-word, case-sensitive match in that same excerpt. Reject a paraphrase such as `distributive law`, an overlong phrase, an invented term or an unusable response. Keep an accepted term with its answer and document for a later reference to that answer. Discard stale results after interruption, disconnect or document replacement. A missing term, a busy model or a timeout leaves the chat and the next question free to proceed.

## Finding passages in the open PDF

1. **Bind the document.** The browser knows which upload is open. Resolve its validated 12-character hex ID under the existing uploads root. Read only its `pages.json`. Accept a 1-based anchor page within its page count. `earlier_pages` means page numbers strictly below the anchor. `open_document` includes all pages of this upload. Page 1 has no earlier pages. The tool has no argument for another upload, a filesystem path or a URL. [Existing validated sidecar reader](../demo/backend/controller/tutor_controller.py)
2. **Form short excerpts.** Skip pages with empty text. Split each eligible page into contiguous passages, preferably at paragraph or sentence boundaries. Start with a 320-character maximum and up to 40 characters of overlap for long passages. Store the page and half-open character offsets into the exact extracted string. Trim surrounding whitespace by moving the offsets. Use normalized, case-folded text for matching, and keep the original text for quoting. A PDF page number is its position in the file. A printed book may label that same page differently.
3. **Rank passages with ordinary code.** Prefer an explicitly quoted phrase, then meaningful overlapping query terms weighted by how rarely they occur in the document. Break ties by PDF page and start offset. Collapse overlapping hits from the same passage. For a follow-up referring to the preceding answer, use an already accepted term as an additional search term. Start immediately with Gemini’s query if the term is absent or still pending.
4. **Verify and return up to two excerpts.** For each candidate, check the requested scope and stored 1-based page number, validate the offsets, and take the quote from `pages[page - 1].text[start:end]`. Return one candidate if only one qualifies, or `no_match` if there are no hits. A verified quote establishes where the words occur. Gemini reads the candidates and judges which, if any, supports the student’s question. Repeated wording can occur on several pages, so cite the actual occurrence.

For the pilot, read and rank the sidecar on an explicit lookup. Use a worker thread for file I/O and scoring. Start with a **2 MiB sidecar and 200 PDF pages** as lookup limits. Check the file size before reading. An oversized upload can still be studied through the existing watcher. Return `unavailable` for its lookup. [Planned document search](AI_Study_Workspace_Project_Architecture.md#81-large-documents--search)

## One lookup on the wire

**Session setup.** In laptop mode add `find_supporting_passage` to `bidiGenerateContentSetup.tools[].functionDeclarations[]`. Keep the audio modality, output transcription, context compression and one-use credential. Instruct Gemini to explain ordinary questions directly and fully. When a student requests a documentary source, call the function once with the question’s workspace reference. Wait for its result before citing a page, and cite an excerpt only when its content supports the answer. Test the synchronous round trip with the team’s constrained credential. [Token constraints](https://ai.google.dev/gemini-api/docs/ephemeral-tokens) · [Live tools](https://ai.google.dev/gemini-api/docs/live-tools)

The function takes three required strings. `query` contains 1–240 characters of search terms drawn from the question and the shared mark or selection. For “where did we learn this?” Gemini sends terms such as “factor outside brackets,” replacing the ambiguous word “this.” `scope` is `earlier_pages` or `open_document`, and `context_ref` is a short reference issued by the browser. That reference identifies a frozen question context within this socket. It carries no file path or document ID. Declare the function in the constrained server configuration and keep the browser's existing setup handshake. Confirm the combination in the first live test.

**1. Gemini asks the browser.** This is an illustrative inbound WebSocket frame. The IDs in these examples are synthetic.

```json
{"toolCall":{"functionCalls":[{"id":"call_17","name":"find_supporting_passage","args":{"query":"factor outside brackets multiply each term","scope":"earlier_pages","context_ref":"r7"}}]}}
```

**2. The browser asks FastAPI.** Suppose `r7` is bound to PDF page 6 of the active upload. The proposed same-origin route is `POST /api/documents/0123456789ab/supporting-passage`. The browser supplies the document ID and anchor page from that binding. Locally, the HTTP request and successful response look like this.

```json
{"query":"factor outside brackets multiply each term","scope":"earlier_pages","anchor_page":6}
```

The browser may include a previously validated `term_hint` in this local request when the question refers to that term. Here the search has two candidates. The local response retains the exact source offsets for each.

```json
{
  "status": "found",
  "passages": [
    {"page": 2, "start": 0, "end": 61, "quote": "Multiply each term inside the brackets by the factor outside."},
    {"page": 4, "start": 0, "end": 48, "quote": "Group the terms inside brackets before division."}
  ]
}
```

**3. The browser completes the function call.** Send the status and verified page and quote pairs in a single `toolResponse` on the originating socket, using the incoming function name and call ID. [Live WebSocket message types](https://ai.google.dev/api/live)

```json
{
  "toolResponse": {
    "functionResponses": [{
      "id": "call_17",
      "name": "find_supporting_passage",
      "response": {"output": {"status": "found", "passages": [
        {"page": 2, "quote": "Multiply each term inside the brackets by the factor outside."},
        {"page": 4, "quote": "Group the terms inside brackets before division."}
      ]}}
    }]
  }
}
```

**4. Gemini answers and the app displays provenance.** Page 2 explains multiplication into brackets. Page 4 discusses division. Gemini can quote the page 2 rule and apply it to the circled expression. Stream its transcript immediately. Under the completed answer, display **Source · PDF page 2** and the stored excerpt when the citation identifies it unambiguously. If two candidates share a page, use the quoted words to identify the cited excerpt. If the answer cites neither or the match is ambiguous, leave the transcript on its own. Keep the student’s current page in view. [Answer rendering](../demo/frontend/assets/js/tutor-chat.js) · [Watcher behavior](../demo/frontend/assets/js/watcher.js)

| Status returned to Gemini | When it applies and what the student should hear |
|---|---|
| `found` | One or two exact excerpts are in scope. Gemini decides whether to cite either, both or neither. |
| `no_match` | Searchable text yielded no hits, or the earlier-page range was empty. Say the search found no passage for that query in scope. |
| `no_text` | The range contained pages, all lacking extractable text. Offer to work from a page the student opens. On mixed documents, a failed search should say “in the searchable text.” |
| `unavailable` | The sidecar could not be read or the search exceeded its time or size budget. Continue with visible evidence and acknowledge the missing source. An offline term helper still permits PDF search. |
| `context_changed` | The browser can no longer match the call to the question's page, mark or turn. Omit the citation and, if necessary, ask which page the student meant. |
| `invalid_request` or `limit_reached` | Unknown tool, invalid fields or an additional call beyond the one lookup allowed for this question. Return a short status for that still-outstanding ID. Never execute an undeclared operation. |

The local route returns search outcomes as JSON. Invalid input can use HTTP 422, missing documents 404 and temporary service failure 503. Translate these at the browser boundary before answering Gemini. If the session is still open, a slow or failed HTTP request must settle its outstanding Live call. A server-cancelled call needs no response.

## Keeping the result attached to the right question

- **Typed and Explain turns.** In `chat.sendQuestion`, capture a new reference alongside the current socket, document generation, document ID, PDF page and selection/mark revision before awaiting `call.ready`. Send the reference as a small context part with the actual question. Activate the binding when the existing socket, document and page guards allow the question to be sent. A same-page mark or selection change during setup preserves both versions in that question. Once the question is sent, retire its lookup binding on a superseding question or subsequent change of the referenced evidence. Accept a tool request only for an active question with a matching reference. Page navigation sets `pageReady = false` before its render callback, so check readiness and the bound page again immediately before returning evidence. [Question dispatch](../demo/frontend/assets/js/voice-controls.js) · [Viewer lifecycle](../demo/frontend/assets/js/document-viewer.js)
- **Spoken turns.** For the first voice trial, announce a fresh short reference with a silent page/mark update before the student asks. Bind it to one unambiguous spoken turn. Retire it on completion, barge-in or a context change. Refresh the reference for the next eligible utterance. Trace whether the target Live connection emits usable voice-activity start/end events and audio offsets. If a boundary arrives late, check it against the page/mark revisions during that audio interval. Overlapping speech, a page change without a clear boundary or a missing reference yields `context_changed`. Typed lookup remains available while normal voice tutoring continues. Capturing a transcript of the student's voice is unnecessary for the search query. [Live voice activity](https://ai.google.dev/api/live#VoiceActivity)
- **Calls and cancellation.** Keep a map of pending call IDs per socket and an `AbortController` for each fetch. Deduplicate a repeated ID. If a frame contains several IDs, run at most one eligible search per turn and answer every other active ID with its status. Process `toolCallCancellation.ids` immediately, abort its fetches and discard their late results. On local invalidation, answer once with `context_changed` if the ID is still outstanding on an open socket. On disconnect or document replacement, retire the socket's map. An old callback must never send to a reconnected socket. [Cancellation messages](https://ai.google.dev/api/live#BidiGenerateContentToolCallCancellation) · [Document close/replacement](../demo/frontend/assets/js/app.js)
- **Audio and UI.** A tool-call frame does not finish the answer. Retire the turn on `turnComplete`, giving `interrupted` precedence if both flags appear. Drop a pending source chip on interruption. If the result already reached Gemini, its citation belongs only to that original answer. Keep tool HTTP failures outside the WebSocket JSON-error handler so a failed local lookup cannot close a healthy call. [Current Live receiver](../demo/frontend/assets/js/live-session.js) · [Current shared finish handler](../demo/frontend/assets/js/tutor-chat.js)

Keep the proposed **4-second backend deadline** for reading, ranking and verifying passages, and the **5-second browser deadline** from receipt of the tool call. Drop late work after cancellation. The optional term job runs after an answer and has no place in either deadline.

## Where to implement it in the demo

| File | Proposed change |
|---|---|
| [Voice controls](../demo/frontend/assets/js/voice-controls.js), [viewer](../demo/frontend/assets/js/document-viewer.js) and [watcher](../demo/frontend/assets/js/watcher.js) | Assemble the first microphone-off question and full watcher snapshot in one send. Reuse the same page text and image builders. Scope the merge to its initiating socket and question. |
| [Backend configuration](../demo/backend/config.py) and [Live token issuer](../demo/backend/controller/voice_controller.py) | Add `LOCAL_EVIDENCE_ENABLED`, default off. In laptop mode add the tool and instructions, and include `document_evidence: true` in the token endpoint's JSON so the browser knows it can send references. Preserve the existing token response shape when off. Keep the Google API key on FastAPI. |
| [Document service](../demo/backend/service/document_service.py) and [existing tutor controller](../demo/backend/controller/tutor_controller.py) | Share the validated sidecar loader currently private to the tutor controller. Preserve the legacy endpoints' missing-document behavior. Keep extraction at upload time. |
| New `demo/backend/models/passage.py` and the [existing documents router](../demo/backend/controller/documents_controller.py) | Define the request/result types above and register the POST route on this already-mounted router. Reject unknown scopes, empty/oversized queries and out-of-range anchor pages. Disable the route when the feature is off. |
| Proposed `demo/backend/service/passage_service.py` | Filter by scope, rank text passages and return up to two exact source slices. This service can run with llama.cpp stopped. |
| [Tutor chat](../demo/frontend/assets/js/tutor-chat.js) and laptop FastAPI | Keep streaming `outputTranscription.text` into the current answer. On uninterrupted completion, a background request may pass a 320-character transcript excerpt to the loopback llama.cpp endpoint. Validate its term before retaining it for a later source query. |
| [Viewer](../demo/frontend/assets/js/document-viewer.js), [watcher](../demo/frontend/assets/js/watcher.js), [workspace lifecycle](../demo/frontend/assets/js/app.js) | Expose the open document ID as a read-only viewer property. Track a revision of the source actually shared with Live. Retire it when a page starts changing, a referenced mark/selection changes or the document closes. Reuse the existing page and document lifecycle events and the watcher's extracted text. |
| [Socket client](../demo/frontend/assets/js/live-session.js), [voice controls](../demo/frontend/assets/js/voice-controls.js) and new `demo/frontend/assets/js/passage-lookup.js` | The socket client decodes tool, cancellation and usage frames, preserving audio handling. Voice controls allocate the question context at the existing send point. The new module owns pending IDs, deadlines, the same-origin POST, and sending exactly one result per active ID back through the original LiveSession. |
| [Tutor chat](../demo/frontend/assets/js/tutor-chat.js) and [frontend entry point](../demo/frontend/index.html) | Track each eligible turn’s answer element and stage its verified candidates. Render the identified citation as plain text on successful completion. Update the app module version consistently across imports. [Version regression test](../demo/frontend/tests/module-version.test.cjs) |

The first host is a single-user laptop. Bind FastAPI and the optional llama-server to loopback and serve the frontend from FastAPI. Restrict the new document route to same-origin browser use. The existing file route has no document ownership check. A shared deployment would also need server-side document ownership. Record timings, outcomes and candidate counts for the pilot. [Current middleware](../demo/backend/app.py) · [Storage and session boundaries](AI_Study_Workspace_Project_Architecture.md#84-sessions-upload-limits--cost-control)

## Build order and acceptance checks

- [ ] **1. Inspect the first question on a mock socket.** Test a typed question with and without a target, **Explain selection** and **Explain mark**. On a fresh microphone-off session with stable evidence, count every outbound `clientContent` frame from setup through delivery, including passive frames. Require exactly one frame with `turnComplete: true`, one question, one dedicated copy of any target, the full page and neighboring text, and the original full-page image. Compare crop bytes and text under the mark. Also check selection and mark together so the untargeted evidence survives. [Existing fake connection](../demo/frontend/tests/call-connection.test.cjs)
- [ ] **2. Exercise changes during connection.** Change the selection, then in a separate run change the ink inside the same bounds. Both the click-time target and the distinct ready-time evidence must reach Gemini with the question attached to the click-time target. Check document close and page switch for a stale question. On reconnect assert a fresh snapshot and zero sends from the old question to the new socket. Start with the microphone and verify an immediate passive page snapshot and zero completed questions until the student asks. Exercise later watcher updates and questions on an already connected socket separately.
- [ ] **3. Prove search and verification offline.** Use the six-page PDF with the page 2 rule, a page 4 distractor, a blank page 5 and the marked expression on page 6. Require the exact page 2 slice `[0, 61)` and at most two in-scope, verbatim excerpts. Include a single hit, more than two hits, a repeated quote, Unicode and line breaks, page 1 with earlier-page scope, scans, missing text, and different uploads. Repeat with the local model stopped. [Upload fixtures](../demo/backend/tests/test_upload.py)
- [ ] **4. Prove the typed Live round trip.** Test feature-off and feature-on token setup. First try the fixed two-candidate result on the fake socket, then on a real constrained session. Replace the fixture with the verified HTTP result. Check that Gemini cites the multiplication passage for the marked equation and can decline two irrelevant candidates. Exercise a no-match query. Verify the call ID, socket and citation under the originating answer. [Token tests](../demo/backend/tests/test_live.py) · [Browser scenario](../demo/backend/tests/live_browser.js)
- [ ] **5. Exercise the optional term helper.** On the laptop try a completed transcript that explicitly names `distributive property`. Check the 320-character input limit, one-to-five-word output and exact match. Reject a plausible paraphrase, a six-word answer and a term found only outside the excerpt. An interrupted turn, including a frame with both interruption and completion, must yield no term. Delay or stop the helper while issuing another ordinary question and a source follow-up. Verify both proceed and chat streams the Gemini transcript throughout.
- [ ] **6. Exercise cancellation and voice.** Test duplicate and multiple call IDs, server cancellation, an unavailable sidecar and late HTTP success. Change the page, replace the document, interrupt the answer and reconnect. Require zero misattached citations or hints, zero sends on a replacement socket and zero lookups triggered by drawing alone. Use `isPrimary: true` for the browser fixture’s pen event. Try a stable-page question and a barge-in on a real microphone before promising spoken source lookup. [Browser runner](../demo/backend/tests/test_live_browser.py) · [Recorded fixture issue](../demo/DEMO_PLAN.md#delivery-and-remaining-checks)

**Laptop launch for the optional term trial.** Register the merged GGUF once, then run one FastAPI process. Record the Ollama build, model hash, peak memory, and warm/cold timings on the actual laptop.

```powershell
Set-Location 'E:\vscode\Notelyzer\AI Model (Fine tuned) for Notelyzer'
& 'D:\Ollama\ollama.exe' create study-evidence -f .\Modelfile
& 'D:\Ollama\ollama.exe' serve
```

In a second PowerShell window:

```powershell
Invoke-RestMethod http://localhost:11434/api/tags
$env:LOCAL_EVIDENCE_ENABLED = '1'
$env:LOCAL_TERM_HELPER_ENABLED = '1'
Set-Location 'E:\vscode\Notelyzer\backend'
.\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000
```

**Planned regression run from the project root.** Add the passage lookup test as part of step 3. Set `LIVE_TEST_BROWSER` to the installed Chrome or Edge executable for the simulated browser scenario. The matched Live sessions use the account-backed model.

```powershell
.\demo\backend\.venv\Scripts\python.exe -m pytest demo/backend/tests/test_live.py demo/backend/tests/test_passage_lookup.py demo/backend/tests/test_live_browser.py -q
$evidenceTests = (Get-ChildItem demo/frontend/tests -Filter '*.test.cjs').FullName
node --test @evidenceTests
```

## Decide what earns a place in the hackathon demo

**First measure the startup change by itself.** Pair the existing dispatch with the single-turn dispatch. Use the same document, question, target, page sequence, model, tutor instruction, microphone state and session history. Keep neighboring pages, full-quality images and the complete Gemini explanation in both runs. Score correctness and necessary reasoning blind. Measure elapsed time from submit or end of speech to the **first visible transcript text**. Report those results before claiming equivalent correctness or latency. Record cold and warm sessions separately. [Chat rendering](../demo/frontend/assets/js/tutor-chat.js)

One fewer copy of an 800-character English selection saves approximately **200 Gemini input tokens** on that startup. An 80-character selection saves roughly **20**. Measure the saving for a duplicate crop from matched Live usage by modality when image token counts are available. Include retained context, tool requests and results where applicable. The legacy HTTP tutor’s `/api/usage` covers a different request path. The earlier **23% estimate** assumes removing neighboring-page text. Run that as a separately labeled experiment with the same quality and latency checks. [Google’s token guide](https://ai.google.dev/gemini-api/docs/tokens) · [Live usage metadata](https://ai.google.dev/api/live#LiveUsageMetadata) · [Session billing](https://ai.google.dev/gemini-api/docs/live-api/best-practices#pricing-billing)

**Then evaluate source lookup.** Use the same 16 scripted questions in each mode below. Include eight answerable earlier-page questions, four direct questions about a visible mark or selection, and four unsupported or unsearchable cases. Include literal wording, paraphrases and competing passages. Record acceptable pages, exact source spans and expected answers before running.

| Mode | What to measure |
|---|---|
| Gemini Live with the single-turn startup and the default watcher | Correct explanations and justified source claims with the visible context. Include a source page never opened in the session. |
| Same setup with ordinary PDF search | Whether the correct passage appears in the two candidates and whether Gemini uses it faithfully. Count a verbatim but irrelevant citation as a failure. |
| Same search with the optional post-answer term helper | Whether an exact copied term improves a later “Where did we learn that?” Count accepted terms, useful follow-ups, misses and stale results. Measure first-visible-text latency for ordinary questions while the helper is running. |

**Proposed showcase gates.** Require exact page and text provenance for every displayed citation, zero wrong-document or interrupted-turn citations, at least 7 of 8 answerable questions grounded on the correct page, and zero invented citations for the 4 unsupported cases. The four direct cases should answer without a lookup. Aim for a warm median tool round trip of at most 2 seconds and a bounded fallback by 5 seconds. Report actual counts, time to first visible text and whole-session cost per correct answer.

The mock trace establishes duplicate dispatch, and the upload fixture establishes the availability of earlier-page text. The term helper on the target CPU, Gemini’s use of returned passages, and matched Live measurements remain acceptance work for the proposed implementation.
