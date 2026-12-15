# Notelyzer hybrid tutor

**Implemented laptop architecture · updated 16 December 2026.** A student circles a confusing step and asks one question. Gemini Live sees the page and mark, hears the student when the microphone is on, and gives the complete explanation. The browser plays the audio and streams Gemini’s transcript directly into chat. A local Ollama helper runs only after an uninterrupted answer and never replaces Gemini’s tutoring role. The public Render deployment is separate from the loopback-only local model.

## How one question moves through the system

```mermaid
flowchart LR
    Q["Question, page and exact target"] --> G["Gemini Live"]
    G --> A["Spoken explanation and streaming transcript"]
    A -->|After an uninterrupted answer| H["Optional local helper copies a named term"]
    H -.->|Optional hint for a later source request| P["FastAPI searches SQLite pages"]
    G -->|Source request via browser tool call| P
    P -->|Up to two verified excerpts and PDF pages| G
```

For a **first typed question, Explain selection or Explain mark** on a microphone-off connection, the browser captures the question and exact target at submission. It sends one completed turn containing the full workspace context, the original full-page image, the current selection or mark, the explicit target, and the question. If the target and ready-time snapshot are identical, only one copy is sent. If the mark changes during setup, both versions are preserved and the click-time target is identified. Microphone-first connections still send a passive page snapshot. [Question dispatch](../frontend/assets/js/voice-controls.js) · [Evidence lifecycle](../frontend/assets/js/evidence-session.js)

## What the student experiences

**A circled algebra mistake.** The student circles `3(x + 2) = 3x + 2` and taps **Explain mark**. Gemini might say, “The distributive property means the 3 multiplies each term inside the brackets. Three times x is 3x, and three times 2 is 6, so the right side is 3x + 6.” Those words appear in chat as Gemini speaks. [Live configuration](../backend/controller/voice_controller.py) · [Transcript rendering](../frontend/assets/js/tutor-chat.js)

After the uninterrupted answer finishes, the local helper may copy **one explicitly named term of one to five words** from **up to 320 Unicode characters** of that transcript. Here it could return `distributive property`. FastAPI accepts only a complete verbatim match in the same excerpt. An interruption, invalid result, busy worker, non-loopback address, or six-second timeout leaves the answer as delivered. [Term helper](../backend/service/term_helper.py)

**A question about an earlier page.** The student then asks, “Where did we learn that?” If the accepted term is available, it can supplement Gemini’s query. Ordinary FastAPI code searches the extracted pages in SQLite and verifies exact page numbers and character offsets for up to two excerpts. Gemini decides which excerpt supports its answer and cites only relevant passages. [Passage service](../backend/service/passage_service.py) · [Passage lookup](../frontend/assets/js/passage-lookup.js)

## Storage and evidence lifecycle

New uploads are stored in SQLite as:

- Document metadata and ownership
- Extracted page text and `has_text`
- Original source bytes split into 1 MiB BLOB chunks
- SHA-256 source integrity hashes
- Completed tutor turns and usage rows

`GET /api/documents/{id}/file` streams chunks in order with the detected MIME type and `Cache-Control: no-store`. Expired documents are removed at startup and every minute. Legacy `pages.json` files remain supported and migrate lazily when read. [SQLite connection](../backend/service/db.py) · [Document repository](../backend/service/document_repository.py)

The browser freezes the document, page, revision, selection, and target under a short `context_ref`. A reference is valid only while that context is current. Pending work is canceled or marked `context_changed` after a page change, replacement, interruption, or stale response. One lookup per turn is allowed, repeated IDs are deduplicated, and active calls settle within five seconds.

## What sending the target once saves

A mocked first **Explain selection** sent one question and two dedicated copies of an 800-character selection. **Explain mark** likewise sent the same crop twice, in addition to the full-page image. Removing one identical copy requires no additional Gemini call.

| Duplicate removed on an affected first question | Approximate Gemini input saving |
|---|---|
| One 800-character English selection | 200 text tokens |
| One 80-character English selection | 20 text tokens |
| One identical marked crop | Measure image tokens using matched Live usage data |

The estimates use roughly four English characters per token. The earlier **23% estimate** assumed removing neighboring-page text and is a separate experiment. The default still includes neighboring pages and the full-quality image. [Google’s token guide](https://ai.google.dev/gemini-api/docs/tokens) · [Live usage fields](https://ai.google.dev/api/live#LiveUsageMetadata)

## Acceptance evidence

Current verification includes:

- **110 backend tests and 43 frontend tests** covering uploads, SQLite chunks, ownership, history, usage, passage lookup, cancellation, stale references, and source attribution.
- **Two real Chromium scenarios** covering the existing watcher and the hybrid flow.
- A real Ollama smoke test returning `distributive property` for a named example and `null` for abstention.
- The fine-tuned model’s frozen 26-example benchmark: **80.77% overall accuracy, 9/14 named terms, and 12/12 correct abstentions**.
- SQLite migration dry runs validate existing `pages.json`, source chunks, and usage rows without changing original data.

Before claiming equivalent production performance, run matched real Live sessions with the same document, question, mark, page sequence, model, tutor instruction, and microphone state. Measure correctness, median time to first visible transcript text, and whole-session usage. A real constrained-token `find_supporting_passage` round trip and deployed HTTPS check are still separate acceptance steps. [Detailed evidence plan](GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md) · [Live session billing](https://ai.google.dev/gemini-api/docs/live-api/best-practices#pricing-billing)
