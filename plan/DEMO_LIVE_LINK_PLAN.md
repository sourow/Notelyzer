# Notelyzer — Demo, Live Watcher & API Setup Plan

## 1. Direct Answer: Is the Dual System Built or Do We Have to Edit the Codebase?

**No, the dual system is NOT currently built into the codebase.**
Both the Chatbot (`/api/tutor/ask`) and the Live Watcher (`/api/tutor/ask-crop`) currently share the **exact same single client** in `demo/backend/service/ai_service.py`:
```python
def _get_client() -> openai.OpenAI:
    global _client
    if _client is None:
        _client = openai.OpenAI(
            base_url=settings.OPENROUTER_BASE_URL,
            api_key=settings.OPENROUTER_API_KEY,
        )
    return _client
```
To split them so that Chatbot uses OpenRouter while Live Watcher uses Google AI Studio, **we would have to edit the codebase** (`ai_service.py`, `config.py`, and `tutor_controller.py`).

Per your clear condition:
> *"if we need to edit the codebase we dont need the dual system"*

**Therefore, we do NOT need the dual system.**

---

## 2. The Two Zero-Code-Change Approaches

Both of the following options work **right now with 0 code changes** — only setting values in `demo/backend/.env`:

### Option A (Recommended): 100% Google AI Studio Gemini (Zero Code Edits)
Google AI Studio provides a drop-in OpenAI-compatible REST endpoint.
Because `ai_service.py` uses the standard OpenAI SDK client, you can route **both Chat and Live Watcher Vision** directly through Google AI Studio without touching a single line of Python code:

```dotenv
# Point the backend client directly to Google AI Studio's OpenAI endpoint:
OPENROUTER_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
OPENROUTER_API_KEY=AIzaSy...your_google_ai_studio_key_here

# Both Chat and Live Watcher use Gemini Flash:
FAST_MODEL=gemini-2.5-flash
FAST_MODEL_FALLBACK=gemini-2.0-flash
VISION_MODEL=gemini-2.5-flash

# Voice TTS uses the same Google key:
TTS_PROVIDER=gemini
GEMINI_API_KEY=AIzaSy...your_google_ai_studio_key_here
GEMINI_TTS_MODEL=gemini-3.8-flash-lite-tts
GEMINI_TTS_VOICE=Kore
```
- **Codebase edits:** 0
- **Keys needed:** Just 1 key (Google AI Studio)

---

### Option B: 100% OpenRouter (Zero Code Edits)
Use OpenRouter for both Chatbot and Live Watcher Vision:

```dotenv
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_API_KEY=sk-or-v1-...your_openrouter_key_here

# Free chat model:
FAST_MODEL=google/gemini-2.0-flash-exp:free
FAST_MODEL_FALLBACK=meta-llama/llama-3.3-70b-instruct:free

# Free multimodal vision model for Live Watcher marks:
VISION_MODEL=nvidia/nemotron-3.5-super-vl:free

# Voice TTS via Gemini (separate key) or OpenRouter Fish Audio:
TTS_PROVIDER=gemini
GEMINI_API_KEY=AIzaSy...your_gemini_key_here
GEMINI_TTS_MODEL=gemini-3.8-flash-lite-tts
GEMINI_TTS_VOICE=Kore
```
- **Codebase edits:** 0

---

## 3. Current Live Watcher Status Summary

- **Layered Canvases:** Document Layer 0, PDF text layer Layer 0T, Ink Canvas Layer 1b.
- **Stylus / Mouse Capture:** Pen and highlighter drawing with palm rejection.
- **Idle Debounce & Clustering:** Groups marks within 60px; idle pause (~1.5s pen / ~1.0s highlighter) triggers the `[💡 Explain mark]` smart pill.
- **Crop Generation & Text Extraction:** Merges canvas pixels and extracts underlying PDF spans.
- **Backend Multimodal Streaming:** `POST /api/tutor/ask-crop` receives the PNG crop and streams the answer via SSE.
- **Formulas & Voice Output:** KaTeX math formula rendering and sentence-by-sentence spoken TTS.
- **Tests:** 62/62 tests passing.
