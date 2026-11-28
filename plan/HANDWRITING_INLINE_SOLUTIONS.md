# Handwriting-aware solutions inside the note

**Post-sprint backlog, November 28, 2026.** This November 21 proposal extends the full workspace with opt-in handwriting recognition and placement of worked solutions. Prototype it in the new product workspace after the competition sprint. The existing demo is frozen. The sprint’s learning feature is a comprehension check after a cited explanation. [Sprint scope](ZERO_TO_LAUNCH.md) · [Project architecture](AI_Study_Workspace_Project_Architecture.md) · [Watcher specification](DOCUMENT_WATCHER_SPEC.md)

## Student experience

The student enables **Suggest on page**, writes a problem or an unfinished task with the pen, and pauses. Notelyzer reads the handwriting and surrounding note, then previews a full worked solution in an empty area on the same page. The student can **Accept**, **Dismiss**, or **Correct what I wrote**. Accepting places the solution on the note for the current document session.

For example, after the student writes `2x + 5 = 13`, a preview underneath could show `2x = 8` followed by `x = 4`. If the model cannot distinguish a handwritten 5 from an S, it asks “Did you write 5 or S?” If it understands the words but needs to know what task to perform, it asks the student for instructions. Let the model interpret both math and written tasks using the available evidence.

## Decisions and architecture impact

| Area | Current behavior | Proposed change |
|---|---|---|
| Math assistance, architecture §5.4 | The spec describes checking handwritten steps and displaying a diagnostic in the tutor panel. | Introduce an opt-in, on-page worked solution with preview and explicit acceptance. The existing diagnostic is a separate action. |
| Watcher triggers, watcher §4.2 | Ordinary pen marks can silently supply context to a Live call. The math design treats pauses as thinking time. | Only **Suggest on page** requests a solution after a writing pause. Students can use it with the microphone off. |
| Presentation, architecture §4 | The viewer aligns the document, PDF text, ink and interaction layers. | Place previews and accepted annotations above the page in normalized coordinates. Adapt line height, spacing, slant and pen color to nearby writing. Use a legible handwritten-style renderer for prose and KaTeX for math. |
| Page state, architecture §8.5 | The demo clears the stroke list when the page changes. | Retain both student ink and accepted annotations across page turns for the open document. Closing, refreshing or replacing the document ends the session. |
| Model and API, architecture §7 | Gemini 3.8 Live handles audio, text, and visual context in one interactive session. | Add a silent server-side multimodal request using the same Google key and configurable `GEMINI_INLINE_MODEL`, initially `gemini-3.8-flash`. This adds a second model and separately billable requests. Verify access and handwriting quality in the first milestone. |

The first release adapts the appearance from local stroke measurements. Personal letter-shape training, cross-session persistence, and exporting a modified PDF are future extensions. [Current watcher](../demo/frontend/assets/js/watcher.js) · [Current viewer](../demo/frontend/assets/js/document-viewer.js) · [Live session](../demo/frontend/assets/js/live-session.js)

## Implementation

### 1. Capture a stable writing region

- Reuse normalized pen coordinates, stroke bounds, clustering, and composite cropping from the watcher. Join nearby handwritten lines into one active region so a continuation retains the preceding steps.
- Begin with a two-second pause after pen-up in Suggest mode. Restart the timer when writing resumes. Reserve automatic requests for meaningful pen input. Ignore highlighter input and tiny accidental marks, and treat a circle or underline alone as ordinary document context.
- Capture an ink-only crop and a composite crop of the same region at the same revision. The ink-only view identifies what the student wrote; the composite supplies the printed question or diagram underneath. Supply the relevant page text as additional context.

### 2. Recognize the writing and generate a solution

- Add `POST /api/tutor/inline-solution` to FastAPI. Accept the document ID, page number, normalized bounds, two bounded images and an optional corrected transcription or student clarification. Resolve page text from the existing document store. Validate document and page, bounds, image types and sizes, and model response structure. Keep the Google key on the backend.
- In one request, ask the model to transcribe the student's writing, identify the intended task, and return one of the following outcomes.

| Outcome | Response and UI behavior |
|---|---|
| `solution` | Return the transcription and a concise, complete sequence of plain-text or LaTeX lines. Continue from the student's last valid step. Identify any correction to an earlier step explicitly. Show **I read this as…** beside the preview. |
| `clarify` | Return the transcription so far and one focused question about an ambiguous symbol, missing fact, or intended task. Let the student correct the transcription or type an instruction, then resubmit against the same writing revision. |
| `no_action` | For an incidental mark or an unidentifiable task, keep the page quiet. Provide **Suggest here** for an explicit retry. |

- Render generated prose through text nodes and render math with trusted HTML disabled. Keep the silent result independent of microphone capture and audio playback. [Google model capabilities](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash)

### 3. Place the solution in empty space

- Measure the rendered solution block at a legible size. Try below the source writing first, then beside it. Compare candidate rectangles against PDF text bounds, ink strokes, accepted annotations and rendered page pixels. Pixel checks matter on scans and diagrams that have no text spans.
- If the full block will not fit, display a side preview with **Choose placement**. Commit only where the complete solution fits. If no region fits, keep it readable in the side preview.
- Use nearby pen strokes to estimate style; fall back to current pen settings when the sample is too small. Label the preview **AI suggestion** and anchor it to the page so it follows scrolling and resizing.

### 4. Accept, undo and manage session state

- Store accepted work as a separate annotation object with source region, formatted content, style and position. Preserve the original document pixels and student ink. Dismiss removes the preview; one Undo immediately after Accept removes the whole solution block.
- Store page state in memory per open document and page. Restore ink and accepted work together on page return. Include accepted work in subsequent tutor context. Exclude pending previews from recognition and suppress suggestion triggers on AI-generated annotations.
- Key each request to the document, page, and ink revision. Allow one outstanding automatic request per active region. Invalidate pending results on new writing, undo, clear, page turn, mode change or document replacement. Ignore late responses. Dismiss suppresses regeneration until the student changes the writing or explicitly retries.
- On provider timeout, quota exhaustion or invalid output, keep the ink and offer manual retry. Ordinary pen and Live call behavior must remain usable throughout.

## Delivery and acceptance

1. **Recognition spike.** Verify the configured model with representative samples before adding a suggestion UI to the new product. Include clear equations, multi-line work, a non-math task, an ambiguous symbol, missing instructions and a circled printed phrase. Record transcription accuracy, whether the chosen action was appropriate, and whether the solution was correct as separate observations. Review failures before enabling automatic suggestions.
2. **State and placement.** Implement per-page state and preview placement with fixture responses. Verify page turns, resizing, high-DPI displays, undo, clear, narrow margins, scanned diagrams, and a completely full page. Confirm student ink survives and automatic placement never covers occupied content.
3. **Opt-in integration.** Connect the watcher, backend, preview and clarification flow behind a default-off feature flag. Exercise out-of-order responses, continued writing, provider failure, dismissal, retry, and replacing the document. Run the existing backend and browser regressions, especially silent mark sharing and voice interruption.
4. **Real-device rehearsal.** On the target stylus device, solve a handwritten task, inspect its transcription, accept the solution, turn the page, return, and undo it. Repeat with an ambiguous symbol and during a Live call. Verify the student can resolve uncertainty and finish without losing ink, hearing an unsolicited response or accepting stale content. Record latency and requests per completed task before releasing this feature to students.

The first implementation checkpoint is the recognition spike. The existing Live key check verifies access to the voice model; the proposed silent model and its structured math output need their own verification.
