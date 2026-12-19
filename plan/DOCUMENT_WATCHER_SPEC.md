# How the document watcher works

The watcher connects the [reader](../frontend/assets/js/document-viewer.js) and [Live tutor](../frontend/assets/js/voice-controls.js). A student can select a sentence or circle an equation, then ask about the specific target. The watcher also shares page changes, selections and completed marks while a Live connection is open.

## From pointer to explanation

| Step | Implemented behavior |
| --- | --- |
| Render | PDF.js draws the page and overlays selectable text. An image has a raster layer only. A transparent ink canvas sits above the document. |
| Draw | The [watcher](../frontend/assets/js/watcher.js) captures one pointer and stores points and bounds relative to the displayed canvas. Pen and highlighter share a stroke list. |
| Group | Nearby stroke bounds form a group. The gap is normalized from 60 CSS pixels using the canvas width. The latest group must span at least 20 CSS pixels in width or height for the Explain action. |
| Offer help | After 1.5 seconds of pen inactivity or 1 second for the highlighter, the Explain button appears near the group for up to 6 seconds. An active Live session can receive the eligible mark as soon as the stroke ends. |
| Prepare context | Intersecting PDF text spans supply text under the mark. For the image crop the watcher combines the document and ink, adds padding and limits the longest side to 1,600 pixels. Scans can still provide the image when there is no selectable text. |
| Ask | [Chat](../frontend/assets/js/tutor-chat.js) submits the target to the Live session. The answer transcript appears incrementally. When the answer finishes, KaTeX can render the math. |

## What Gemini receives

A new microphone session starts with a page snapshot. The first typed or Explain question on a new connection includes the snapshot and the question together. The snapshot contains the filename, up to 16,000 characters from each of the current and adjacent pages, a JPEG of the visible page, and any selection or mark.

If a mark changes while Gemini connects, the browser retains the mark captured at submission and labels it as the target. If both copies match, it sends the crop once. A page change during setup cancels that pending question. During a session the watcher debounces selection updates for 80 ms. Updates provide context, and a submitted question completes a turn.

## Zoom and page changes

Zooming changes the displayed size. When the reader renders a sharper raster, the watcher maps the document and ink to the same crop using their separate backing sizes. A zoom cancels an in-progress stroke and hides the Explain button. Undo removes one completed stroke. Changing pages clears the current strokes and invalidates any pending [evidence lookup](HYBRID_TUTOR.md).

## Regression checks

- [Zoom and coordinate handling](../frontend/tests/document-zoom.test.cjs)
- [Touch and tool interactions](../frontend/tests/mobile-tools.test.cjs)
- [Live question and evidence handling](../frontend/tests/live-evidence.test.cjs)
- [Headless Chromium scenarios](../backend/tests/test_live_browser.py)
