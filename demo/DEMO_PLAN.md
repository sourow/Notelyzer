# Notelyzer demo plan and implementation status

The demo lets a student read a PDF or image, mark the part they are working on, and ask a tutor about it by typing or speaking. This plan describes the implementation on `main` at `4c426ea` (November 28, 2026). [Local setup](README.md) · [Recording script](DEMO_SCRIPT.md)

## What students can do

| Area | Implemented behavior |
|---|---|
| Open a document | Upload a PDF, PNG, JPEG, or WebP. The backend identifies the type from the file signature, applies a 50 MB default limit, and extracts text from each PDF page. The viewer opens at fit width with page navigation. Gemini can see a scanned page or photo as an image. |
| Read on desktop or mobile | Select PDF text with a mouse or by dragging on text with a finger. Zoom from 50% to 400% with a pinch or Ctrl/⌘ + wheel. The viewer sharpens the page after zoom and keeps the ink aligned. On narrow screens, the tutor sits below the document and the conversation can collapse. |
| Ask about a passage or mark | Select text and tap **Explain selection**, or draw with the pen or highlighter using a finger, mouse, or stylus. The watcher groups nearby strokes and offers **Explain mark** after a pause. **Undo** removes the last stroke. **Close document** closes the file and resets the workspace. |
| Talk while reading | Type a question with the microphone off, or choose **Start call** for hands-free conversation. Students can interrupt a spoken answer and ask a follow-up. The tutor panel displays typed questions and streams the tutor’s reply transcript. KaTeX renders delimited math when the reply finishes. |
| Turn the page | The open call follows the new page. A page turn clears the ink, including when returning to a previously marked page. Zooming the current page preserves the ink. Ending the call releases the microphone. Closing or replacing the document ends the session and clears the conversation. |

## How the tutor works

**Browser session.** FastAPI serves the frontend, saves uploads, and exchanges the server’s `GEMINI_API_KEY` for a short-lived, single-use credential at `POST /api/voice/live-token`. The browser then connects directly to Gemini Live. Typed questions, microphone audio, and both Explain actions use that session. If the call disconnects, the student can start a new session. The browser has no automatic fallback to the HTTP tutor. [Token endpoint](backend/controller/voice_controller.py) · [Live connection](frontend/assets/js/live-session.js)

**Document context.** On connection and page changes, the browser shares the rendered page plus extracted text from the current page and one neighbor on each side, up to 16,000 characters per page. While connected, it shares selection changes and eligible completed marks as reference material. A mark includes a crop of the document and ink plus any PDF text underneath. A student can circle an equation, keep reading in silence, then ask “What does this mean?” [Viewer](frontend/assets/js/document-viewer.js) · [Watcher](frontend/assets/js/watcher.js) · [Question and context handling](frontend/assets/js/voice-controls.js)

**Earlier HTTP tutor.** API clients can still call `/api/tutor/ask` for streamed text or `/api/tutor/ask-crop` for a marked region. These routes keep the last six completed question–answer pairs per document in server memory. The text route can try its fallback model after a provider error before the first response chunk. Separate HTTP routes provide transcription and speech synthesis. **`/api/usage` counts completed HTTP tutor requests only.** A session conducted entirely in the browser can leave that counter unchanged. [HTTP tutor](backend/controller/tutor_controller.py) · [Provider settings](../plan/DEMO_LIVE_LINK_PLAN.md)

## Delivery and remaining checks

The original three-day plan delivered uploads, page rendering, selection, the streaming HTTP tutor, and a test that follows an upload through two questions. The setup instructions and recording script are also in the repo. The browser switched to Gemini Live after those milestones. [Upload-to-follow-up test](backend/tests/test_e2e.py) · [Original task checklist](https://github.com/sourow/Notelyzer/blob/4c426ea23188ea47699a7f677c925c5ebf239591/demo/DEMO_PLAN.md)

| Check | Evidence at `4c426ea` |
|---|---|
| Frontend regression tests | All 29 passed, covering zoom, touch and stylus input, call status, upload startup, and module loading. |
| Backend suite with the optional Chrome smoke test enabled | 64 passed. The browser test timed out on automatic mark sharing. Its simulated pen event omits `isPrimary: true`, and the watcher ignores secondary pointers. Supplying that flag in memory made the same scenario pass, including interruption, page changes, and microphone cleanup. Updating the checked-in [browser fixture](backend/tests/live_browser.js) remains open. |
| Public demo and response time | An earlier build has a recorded local rehearsal and real-provider connection check. The November 28 review used a simulated provider. A signed-out rehearsal on the deployed URL and a real-provider latency measurement remain open for this revision. [Earlier verification record](../plan/PRELIMINARY_SUBMISSION.md#8-links-deployment-and-demo-evidence) |

## Planned beyond the demo

- **Storage and retrieval.** Uploaded files and extracted text live under `backend/data/uploads/demo/`. Per-user sessions, saved conversations and per-page ink, OCR, and whole-document search are future work. [Workspace architecture](../plan/AI_Study_Workspace_Project_Architecture.md)
- **Reader and study tools.** Box selection on scans, an eraser, SVG/HEIC import, a scratchpad, and dedicated **Check Math**, **Quiz**, and **Bangla** actions belong to the wider design. [Document watcher specification](../plan/DOCUMENT_WATCHER_SPEC.md)
- **Handwriting solutions.** Today a student can ask the tutor about handwritten work in a crop. The proposed on-page workflow adds recognition, a worked-solution preview, correction, and acceptance onto the page. [Handwriting proposal](../plan/HANDWRITING_INLINE_SOLUTIONS.md)
