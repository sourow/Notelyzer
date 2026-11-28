# Voice agent in the demo slice — short design (2026-11-20)

> **Historical design.** The browser now sends microphone audio and typed questions directly over a Gemini Live session. The transcription and speech endpoints described below remain available to HTTP clients. See the [current demo plan](../../../demo/DEMO_PLAN.md).

**Why:** Owner wants to verify the voice agent actually works, now. Spec
§5.5/§6 (Architecture v2.4) already pins the design; this doc records the
demo-slice adaptations and what "done" means today.

## Intent

Push-to-talk-grade voice loop in the existing demo: mic → transcript →
page-anchored streamed answer → spoken playback, without leaving the page.

## Goals

- `POST /api/voice/transcribe` (multipart audio → `{"text"}`) and
  `POST /api/voice/speak` (text → audio bytes), backed by
  `service/voice_service.py` — direct HTTP to OpenRouter audio endpoints
  (Spec §3.1: not the OpenAI SDK), same key as chat.
- Mic button in the chat form (click to start/stop, MediaRecorder WebM),
  transcript auto-fills + auto-sends the question through the existing
  `/api/tutor/ask` SSE flow; on `done`, the answer is spoken via `/speak`.
- Errors client-safe everywhere (same rule as `b506292`: raw provider
  bodies never reach the UI; full detail in server logs).
- Hermetic pytest coverage: request shape, format/size guards, safe 502s.

## Non-goals (today)

- Push-to-talk hold mode + hands-free toggle preference (single click
  toggle ships; §5.5 mic modes graduate later).
- "check my math" command routing (`/api/tutor/check-math` doesn't exist
  in the demo — every transcript asks normally; noted in README).
- Safari MP4 remux (spec §3.1; Chrome/Edge WebM is the demo path).

## Models / config (decided)

- STT: `STT_MODEL=openai/gpt-transcribe` (spec §3.2 pin; **paid** — needs
  the OpenRouter key credit limit raised above $0).
- TTS: `TTS_MODEL=fish-audio/s2.1-pro-free:free` (owner choice, already in
  `.env`; free tier, rate-limited). `TTS_VOICE` optional, blank default.
- Config keys default empty; `.env.example` documents intended values
  (same rule as FAST_MODEL — Task 1's lesson).

## Approaches considered

1. **Full spec voice now** (backend STT + TTS, direct HTTP) — chosen;
   matches the spec the graduation build will keep.
2. Browser-only Web Speech API STT — rejected: no backend STT seam for
   graduation, Chrome-only, diverges from spec §3.1.
3. Defer again — rejected by owner (wants to validate the voice agent).

## Done means

- Backend suite green with new voice tests (hermetic).
- Live loop verified by owner: speak a question → streamed answer plays
  as audio (needs key limit raised for the STT step; TTS free works).
