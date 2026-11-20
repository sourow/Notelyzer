# Notelyzer — Proof Recording Script (≤ 90 s, 1080p)

Record one continuous take showing a spoken question about a PDF selection,
a follow-up about a pen mark, and an interruption with the microphone still open.

**Before recording (owner checklist):**
- [ ] `demo/backend/.env` has a `GEMINI_API_KEY` with access to `gemini-3.8-live`
- [ ] Server running: `.\.venv\Scripts\python.exe -m uvicorn app:app --port 8000`
- [ ] Browser at `http://127.0.0.1:8000/`, window 1920×1080, DevTools closed
- [ ] Recorder captures your question and the browser's audio. Test the sound levels.
- [ ] A digital (text-layer) PDF prepared, e.g. lecture notes containing a
      math formula (so KaTeX shows) — a 3+ page document

## Recording beats (≈ 85 s total)

| # | Time | Action | What it proves |
|---|---|---|---|
| 1 | 0:00–0:10 | Show empty workspace; click **Upload document**, pick the prepared PDF | First-bytes type detection, page extraction, fit-width render |
| 2 | 0:10–0:20 | Click **Start call**, grant mic access and select a paragraph | Page and selection are shared with the tutor |
| 3 | 0:20–0:45 | Ask aloud “What does this selection mean?” and listen | Spoken answer and transcript in the tutor panel |
| 4 | 0:45–0:60 | Circle a formula, ask “What is this?” and interrupt with a follow-up | The mark is shared automatically and the mic stays open |
| 5 | 0:60–0:72 | Click page `>` to page 2, ask "what is this page about?" | Page-anchored context window (±1 page) follows the viewer |
| 6 | 0:72–0:85 | Click **End call** and show the completed transcript | The microphone is released |

Leave the page and answer on screen for three seconds.

## If something fails mid-take

- Check the live status message. For a disconnected call, click **Start call** again.
- For model access errors, check the Google project key and available quota.

## Screenshots to capture (PNG, 1080p+, after the video)

1. **Workspace** — PDF page rendered with the text layer, tutor panel beside
   it, at least one streamed answer visible (file: `proof_workspace.png`).
2. **Chat with LaTeX** — answer bubble showing rendered math (KaTeX) and the
   `Page n` / `Selection` chips (file: `proof_chat_latex.png`).
3. **Live mark** — the equation circled on the PDF, the tutor reply and the
   listening indicator visible together.
4. (Bonus) **Selection pill** — pill hovering above a highlighted selection
   (file: `proof_selection_pill.png`).

Store the video + screenshots with the Nov 20 submission per
`../plan/HACKATHON_PROGRESS.md`.
