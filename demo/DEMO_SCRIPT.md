# Notelyzer — Proof Recording Script (≤ 90 s, 1080p)

Goal: one continuous screen recording that proves the core loop end-to-end and
captures real token/cost data (AI-Native Build evidence). Nov 20 submission —
record Nov 19 (plan Task 7).

**Before recording (owner checklist):**
- [ ] `demo/backend/.env` has a real `OPENROUTER_API_KEY` (chat errors otherwise)
- [ ] Server running: `.\.venv\Scripts\python.exe -m uvicorn app:app --port 8000`
- [ ] Browser at `http://127.0.0.1:8000/`, window 1920×1080, DevTools closed
- [ ] Recorder capturing full window (1080p), mic OFF (video is silent; the
      chat transcript is the narration)
- [ ] `GET /api/usage` open in a second tab, counter visible at start
- [ ] A digital (text-layer) PDF prepared, e.g. lecture notes containing a
      math formula (so KaTeX shows) — a 3+ page document

## Recording beats (≈ 85 s total)

| # | Time | Action | What it proves |
|---|---|---|---|
| 1 | 0:00–0:10 | Show empty workspace; click **Upload document**, pick the prepared PDF | First-bytes type detection, page extraction, fit-width render |
| 2 | 0:10–0:20 | Drag-select a paragraph (ideally a formula line) → **Explain selection** pill appears → click it | Text layer is mouse-selectable; selection + page context sent |
| 3 | 0:20–0:45 | Watch the answer stream token-by-token into the tutor panel; math renders via KaTeX on finish | True SSE streaming < 2 s to first token; grounded answer; LaTeX |
| 4 | 0:45–0:60 | Type a follow-up in the chat, e.g. "explain step 2 in simpler words" | History (last 6 turns) reaches the model; conversational memory |
| 5 | 0:60–0:72 | Click page `>` to page 2, ask "what is this page about?" | Page-anchored context window (±1 page) follows the viewer |
| 6 | 0:72–0:85 | Switch to the `/api/usage` tab and refresh: show `requests`, token totals, `estimated_cost_usd` | Real token/cost data — the Proof artifact's quantitative evidence |

**End frame:** leave the usage JSON on screen for ~3 s before stopping.

## If something fails mid-take

- Chat error bubble → click **Retry** on camera (this *is* the fallback UX
  feature, Spec §8.6 — retrying is a feature, not a failure).
- If OpenRouter is fully down: switch `.env` to the fallback model id, restart,
  re-record; the scripted-concept-video fallback (plan Timeline, Nov 18
  go/no-go) is the last resort.

## Screenshots to capture (PNG, 1080p+, after the video)

1. **Workspace** — PDF page rendered with the text layer, tutor panel beside
   it, at least one streamed answer visible (file: `proof_workspace.png`).
2. **Chat with LaTeX** — answer bubble showing rendered math (KaTeX) and the
   `Page n` / `Selection` chips (file: `proof_chat_latex.png`).
3. **Usage endpoint** — `GET /api/usage` JSON with non-zero tokens and cost
   (file: `proof_usage.png`).
4. (Bonus) **Selection pill** — pill hovering above a highlighted selection
   (file: `proof_selection_pill.png`).

Store the video + screenshots with the Nov 20 submission per
`../plan/HACKATHON_PROGRESS.md`.
