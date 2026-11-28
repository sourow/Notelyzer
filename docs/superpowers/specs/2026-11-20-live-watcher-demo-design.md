# Demo-grade Live Watcher — short design (2026-11-20)

> **Historical design.** This describes the first watcher implementation. The current browser shares marks through Gemini Live and supports hands-free interruption and gesture zoom. See the [current demo plan](../../../demo/DEMO_PLAN.md).

**Why:** Owner wants the DOCUMENT_WATCHER_SPEC v1.3 vision working in the
demo: AI live-watches the PDF, sees pen marks/selections, answers by voice
live. Approach 1 chosen (demo-grade slice; full v1.3 stays the graduation
build). All inference runs on free OpenRouter models at $0 balance.

## Goals

1. **Ink layer** (Spec §4.2): pen + highlighter canvas over the page;
   Pointer Events capture (pen/mouse/touch, touch ignored while inking);
   strokes stored normalized (§9); undo/clear; tool switching (select vs
   pen vs highlighter) per §4.1 pointer-events rule.
2. **Idle detection** (§4.2.4): ~1.5 s (pen) / ~1.0 s (highlighter) after
   pointerup → proximity-cluster (§4.2.3) → pill near the mark; accident
   filter (§4.2.5); pill auto-hides ~6 s; hides on page change.
3. **Crop-to-AI** (§4.2.9, §5, §6): composite crop (document + ink, padded
   bounds) + text-under-mark (text-layer spans under bounds, §4.2.8) →
   `POST /api/tutor/ask-crop` (multipart) → free vision model
   `VISION_MODEL=nvidia/nemotron-3.5-super-vl:free` → same SSE
   delta/done/error contract as /api/tutor/ask.
4. **Live voice** (§5.5.6): answers spoken **sentence-by-sentence while
   streaming**; spoken questions attach the active context snapshot
   (§4.2.10): recent ink cluster (crop + text) → ask-crop; else current
   text selection; else page context.
5. Client-safe errors everywhere (b506292 rule); hermetic tests.

## Decisions

- Free vision model for crop asks; **fallback**: `VISION_MODEL` unset →
  text-only ask with text-under-mark (graceful degradation, no image part).
- Demo simplifications (documented, expire at graduation): one ink canvas
  (highlighter = low-alpha stroke; intra-stroke overlap darkens), no
  eraser, no zoom/pan, no OCR/SVG/HEIC, in-memory strokes only, pill has
  one action ("Explain"), math-mode has no separate Check Math flow.
- Rate limits: free tier 50 req/day (1,000/day once $10 credits held) —
  owner informed; crop asks and TTS calls count against it.
- True full-duplex realtime voice (barge-in) stays out — realtime audio
  APIs are a graduation item.

## Non-goals (today)

Eraser, zoom/pan-aware pills, lazy OCR, SVG/HEIC/scratchpad, SQLite stroke
persistence, Bangla voice, multi-image asks.
