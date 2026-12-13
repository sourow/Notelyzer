# Notelyzer hybrid tutor

**Proposal for the Idea to Unicorn laptop showcase · 12 December 2026.** A student circles a confusing step and asks one question. Gemini Live sees the page and mark, hears the student when the microphone is on, and gives the complete explanation. The browser plays the audio and streams Gemini’s own transcript directly into chat. The proposed saving comes from sending an identical selection or crop once when a question opens the connection. [Question and page dispatch](../demo/frontend/assets/js/voice-controls.js) · [Tutor chat](../demo/frontend/assets/js/tutor-chat.js)

The proposed host is the team’s i5-1235U laptop with Iris Xe and approximately 16 GB RAM. FastAPI would search the open PDF on that machine. The optional text model for the trial is LiquidAI LFM2.5-1.2B-Instruct (QAD-Q4_0, 696 MB), served through llama.cpp. The public Render demo is a separate deployment. [Original architecture](AI_Study_Workspace_Project_Architecture.md) · [Model weights](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/blob/main/LFM2.5-1.2B-Instruct-QAD-Q4_0.gguf)

## How one question moves through the system

```mermaid
flowchart LR
    Q["Question, page and exact target"] --> G["Gemini Live"]
    G --> A["Spoken explanation and streaming chat transcript"]
    A -->|After an uninterrupted answer| H["Optional local helper copies a named term"]
    H -.->|Available hint for a later source request| P["Laptop searches the open PDF"]
    G -->|Source request via the browser| P
    P -->|Up to two verified excerpts and PDF pages| G
```

For the **first typed question, Explain selection or Explain mark** that opens a microphone-off session, capture the question and its exact target at the click. When the connection is ready, send one completed turn with the full workspace context, the existing full-page image at its original watcher quality, any current selection or mark, the question’s target and the question. The workspace context includes the filename, current PDF page and available previous, current and next page text. Preserve the watcher’s crop quality and text under the mark. [Viewer context](../demo/frontend/assets/js/document-viewer.js) · [Watcher images and marks](../demo/frontend/assets/js/watcher.js)

If the target and the watcher snapshot contain the same selection or crop, one copy can serve both roles. If a student circles a second line during connection, send both the new mark and the original question target, clearly identifying which line they asked about. Selected words that also occur in the page text stay in that text. Starting with the microphone sends the usual silent page snapshot so Gemini can hear the first spoken question with context. Ordinary questions go straight to Gemini, even when the local helper is busy or offline. [Live dispatch](../demo/frontend/assets/js/voice-controls.js)

## What the student experiences

**A circled algebra mistake.** The student circles `3(x + 2) = 3x + 2` on page 6 and taps **Explain mark**. Gemini might say, “The distributive property means the 3 multiplies each term inside the brackets. Three times x is 3x, and three times 2 is 6, so the right side is 3x + 6.” Those words appear in chat as Gemini speaks. [Live configuration](../demo/backend/controller/voice_controller.py) · [Transcript rendering](../demo/frontend/assets/js/tutor-chat.js)

After the uninterrupted answer finishes, the local 1.2B helper may copy **one explicitly named term of up to five words** from **up to 320 characters** of that answer’s transcript. Here it could return `distributive property`. The app accepts only a complete, verbatim match in that same excerpt. An interruption, an invalid result or a timeout leaves the answer as delivered.

**A question about an earlier page.** The student then asks, “Where did we learn that?” The accepted term can help resolve “that” if it is already available. Ordinary laptop code searches earlier pages of the open PDF and verifies the exact wording and PDF page number of up to two excerpts. Gemini decides which excerpt supports its answer, cites the relevant page, or says the search found insufficient support. [Detailed lookup plan and demo checks](GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md)

## What sending the target once saves

In a mocked connection through the current demo, a fresh **Explain selection** sent one question and two dedicated copies of an 800-character selection. **Explain mark** likewise sent the same crop twice, in addition to the full-page image. Removing one identical copy requires no additional Gemini call. [Page and question assembly](../demo/frontend/assets/js/voice-controls.js)

| Duplicate removed on an affected first question | Approximate Gemini input saving |
|---|---|
| One 800-character English selection | 200 text tokens |
| One 80-character English selection | 20 text tokens |
| One identical marked crop | Measure image tokens using matched Live usage data |

The text estimates use roughly four English characters per token. Actual usage depends on the content and session. The earlier **23% estimate** assumed removing neighboring-page text. That is a separate experiment. The default sends those pages and lets Gemini give the full answer. [Google’s token guide](https://ai.google.dev/gemini-api/docs/tokens) · [Live usage fields](https://ai.google.dev/api/live#LiveUsageMetadata)

## Acceptance checks

For a fresh typed question and each Explain action, capture every outgoing workspace and question message from setup through submission. With a stable target, require a single completed message carrying one question, one explicit copy of the target, the full page context and the original image data. Repeat with a mark or selection that changes during setup. Check a reconnect and a microphone-first start separately so each new socket receives its own context and passive updates remain silent. [Detailed test cases](GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md#build-order-and-acceptance-checks)

Before claiming equivalent performance, run matched Live sessions with the same document, question, mark, page sequence, model, tutor instruction and microphone state. Score the correct result and necessary reasoning blind. Measure time from submitting the question or finishing the utterance to the **first visible transcript text**. Report correctness, median latency and whole-session usage together. The product target is under two seconds to first visible text. A mock dispatch trace establishes the repeated payload. Live correctness, latency and billed savings still need measurement. [Product target](AI_Study_Workspace_Project_Architecture.md#design-principles) · [Live session billing](https://ai.google.dev/gemini-api/docs/live-api/best-practices#pricing-billing)
