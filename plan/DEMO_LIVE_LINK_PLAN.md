# Demo setup and AI provider routing

**Idea to Unicorn demo reference, November 28, 2026.** These settings document the frozen implementation at `4c426ea`. The individual Zero to Launch build starts in a fresh project with its own tool declaration. [Entry checklist](ZERO_TO_LAUNCH.md)

The browser tutor uses one Gemini Live session for typed questions, spoken questions, and the **Explain selection** and **Explain mark** actions. To run the workspace locally, set `GEMINI_API_KEY` on the backend using a Google project with access to the configured `gemini-3.8-live` model. FastAPI serves both the workspace and its API. Microphone capture requires localhost or HTTPS. [Run instructions](../demo/README.md#run-it) · [Demo plan](../demo/DEMO_PLAN.md)

## Browser and HTTP settings

| Caller | Route | Configuration and behavior |
|---|---|---|
| Browser workspace | `POST /api/voice/live-token`, then a direct Gemini WebSocket | The backend uses `GEMINI_API_KEY` to issue a single-use credential. The browser sends the current page image, nearby text, selection changes, and marked regions to the open session. Questions request spoken answers with a streamed reply transcript. |
| HTTP text tutor | `POST /api/tutor/ask` | Uses `OPENROUTER_BASE_URL`, `OPENROUTER_API_KEY`, and `FAST_MODEL`. Set `FAST_MODEL_FALLBACK` for a second attempt if the primary provider fails before streaming begins. |
| HTTP crop tutor | `POST /api/tutor/ask-crop` | Shares the text tutor’s base URL and key. With `VISION_MODEL` configured, it sends the crop to that model. With the setting empty, it sends a text question with any supplied text under the mark to `FAST_MODEL`. |
| HTTP audio clients | `POST /api/voice/transcribe` and `POST /api/voice/speak` | Transcription uses the configured OpenRouter-compatible audio endpoint and `STT_MODEL`. Speech synthesis uses `TTS_MODEL` for MP3, or `TTS_PROVIDER=gemini` with the Google key for WAV. |

Changing the HTTP model settings affects callers of those routes. Browser questions and watcher updates continue to use Gemini Live. If Live disconnects, the user starts a new session. The usage endpoint aggregates completed HTTP text and crop requests. [HTTP tutor](../demo/backend/controller/tutor_controller.py) · [Voice controller](../demo/backend/controller/voice_controller.py) · [Browser session](../demo/frontend/assets/js/voice-controls.js)

## Checking the public demo

The [submission record](PRELIMINARY_SUBMISSION.md#8-links-deployment-and-demo-evidence) contains the recorded Render configuration. To verify a deployment, open its HTTPS URL in a signed-out browser, check `/api/health`, upload a PDF, and ask about a selection. Start a call, circle a new region, interrupt the reply, and turn the page. End the call and confirm the microphone is released. The [demo plan](../demo/DEMO_PLAN.md#delivery-and-remaining-checks) records which checks have run against the current revision.
