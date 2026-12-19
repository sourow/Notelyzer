# Gemini Live and local evidence

A student circles `3(x + 2) = 3x + 2` and asks why the expansion is wrong. Gemini sees the [page and mark](DOCUMENT_WATCHER_SPEC.md), explains the distributive property and streams its speech and transcript. If the student then types “Where did we learn that?”, Gemini can request exact passages from earlier pages.

## Enable source lookup

Both features default to off in [backend/.env.example](../backend/.env.example). Edit `backend/.env` and restart FastAPI. The workspace still requires a Gemini key for Live tutoring.

| Setting | Effect |
| --- | --- |
| `LOCAL_EVIDENCE_ENABLED=1` | Advertises the passage tool when the browser requests a Live token with `document_evidence=1`. The lookup runs in Python and requires no local model. |
| `LOCAL_TERM_HELPER_ENABLED=1` | With evidence enabled, allows the browser to request a term after an uninterrupted answer. |
| `OLLAMA_BASE_URL` and `OLLAMA_MODEL` | Default to `http://127.0.0.1:11434` and `study-evidence:latest`. Ollama must run on the FastAPI host's loopback interface. See the [training and model guide](../training/PLAN.md). |

### 1. Bind evidence to a question

The [token route](../backend/controller/voice_controller.py) scopes the credential to the Live model and includes the optional `find_supporting_passage` tool. The [browser](../frontend/assets/js/evidence-session.js) assigns a short `context_ref` to a question and records the document, page, revision and selection. Voice activity offsets help associate microphone input with the page shared at that time. Overlapping answers, interruptions and context changes invalidate attribution.

### 2. Extract an optional hint

For a completed answer the browser can send the transcript to `POST /api/tutor/term-hint`. The [helper](../backend/service/term_helper.py) uses the [training formatter](../training/corpus.py) to send Ollama up to 320 Unicode characters, trimming a partial word at the end. It accepts only one to five complete words copied verbatim from that excerpt. In the example, the hint could be `distributive property`.

A busy worker, invalid answer or six-second timeout yields no hint. The browser never waits for a hint before displaying the answer. A later typed question referring back to that answer can use a ready hint on the same page.

### 3. Retrieve exact text

Gemini supplies a query, scope and reference. The [browser lookup](../frontend/assets/js/passage-lookup.js) validates the arguments and derives the document ID and anchor page from its own snapshot. It allows one lookup per turn, deduplicates tool call IDs and aborts obsolete work. The browser allows five seconds for the result.

The authenticated [document route](../backend/controller/documents_controller.py) accepts `earlier_pages` or `open_document` and checks ownership. [Search](../backend/service/passage_service.py) has a four-second deadline, a 200-page limit and a 2 MiB cap on extracted UTF-8 text. These limits apply to lookup independently of the upload size limit.

Search ranks quoted phrases, weighted query words and optional hint words. It returns up to two non-overlapping excerpts with PDF page numbers and exact character offsets into the stored text. A blank scan can produce `no_text`. Other outcomes include `no_match` and `unavailable`.

### 4. Display citations

The browser returns verified excerpts to Gemini over the Live socket. The [transcript renderer](../frontend/assets/js/tutor-chat.js) shows a source chip and quotation when it can match a referenced page to a returned excerpt. Ambiguous references can be omitted. Exact offsets establish where the words came from. A reader still needs to judge whether they support the explanation.

## Evidence and limits

[Backend lookup tests](../backend/tests/test_passage_lookup.py) cover matching, page ranges, Unicode boundaries and timeouts. [Browser-side checks](../frontend/tests/passage-lookup.test.cjs) cover cancellation and invalid references. [Chromium tests](../backend/tests/test_live_browser.py) simulate provider messages and local inference. The [held-out benchmark](../training/PLAN.md) measures extraction accuracy. Real Gemini tool calls, deployed latency and voice quality require separate live measurements.
