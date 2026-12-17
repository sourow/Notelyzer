# Notelyzer — Hackathon Progress Tracker

This tracker records competition milestones and dated decisions. Updated November 28, 2026, Asia/Dhaka. The Zero to Launch rules come from the portal excerpt supplied by the entrant. [Individual entry checklist](ZERO_TO_LAUNCH.md) · [Master Prompt](MASTER_PROMPT.md)

## 1. Milestones as of November 28, 2026

| Event | Deadline or scheduled date (GMT+6) | Calendar days left | Status |
|---|---|---:|---|
| Idea to Unicorn preliminary | November 20, 2026 | Closed | Accepted, confirmed by the owner on November 28. |
| Zero to Launch individual preliminary | December 1, 2026 at 11:59 PM | 3 | Window opened November 25 at 12:00 AM. Portal shows **Not applied**. |
| Zero to Launch synchronized final | Start time unannounced | — | Invitation only, up to 100 finalists, 60 minutes. |
| Congress Day | December 26, 2026 | 28 | Earlier event schedule. Check final notices for day-of logistics. |

---

## 2. Phase 01 — Idea to Unicorn (submission due Nov 20)

### Status on 2026-11-28

The owner confirmed that the Idea to Unicorn preliminary was accepted. The November 21 portal snapshot recorded the draft answers and evidence available at that point. Its scorecard and prompt library remain specific to this track. [Submission record](PRELIMINARY_SUBMISSION.md)

The owner previously confirmed the hands-free PDF tutor worked locally. The November 20 build passed 65 tests using a simulated Gemini connection for the browser check, and a separate check opened a real Gemini Live session. The viewer used a page window, exact text selection and spatial lookup beneath a mark. The demo is now frozen. [Verified demo commit](https://github.com/sourow/Notelyzer/commit/d315c7f1f8a10068dc6375a27dca4f3cc92586a3) · [Demo status](../demo/DEMO_PLAN.md)

<details>
<summary>November 17 planning snapshot — original estimates, checklist and proposed answers</summary>

**Project status on 2026-11-17:** planning-phase complete (Architecture v2.4 + Watcher spec in `plan/`), **no code yet**.

### Form structure & point weights (confirmed 2026-11-17)

Total ≈ **190 pts** across **9 required items (0/9 done)**. **AI-Native Build is 58% of the score — spend the 3 days there.**

| Section | Points | Items | What we already have |
|---------|-------:|:-----:|----------------------|
| Story | 30 | 5 | Architecture §1 (vision) + §5 (flows) — drafts adapt directly |
| Proof | 25 | 2 | ⚠️ No code yet — artifact decision needed today |
| AI-Native Build | **110** | ? | Decisions D1–D4 ready: 4 token techniques, no-RAG rationale, /docs candidate |
| Data Lifecycle | 25 | ? | Architecture §8.3–8.5: lazy OCR, per-session storage, ownership checks, SQLite schema, upload limits |
| Prompt Library | — | 2 | Real material exists: SKILL.md protocol, architecture-refinement prompts, decision prompts |
| Team | — | ? | TBD |

### Submission checklist

- [ ] Open every form section, list the exact 9 required items here as sub-checklists
- [ ] **Story (30):** draft 5 answers from Architecture §1/§5 — problem, user, solution, differentiation, vision
- [ ] **Proof (25):** artifact decided (D5) — vertical slice per `demo/DEMO_PLAN.md`; fallback = scripted concept video. Deliverables: screenshots + ≤90 s recording + `/api/usage` cost data (demo plan's DEMO_SCRIPT task)
- [ ] **AI-Native Build (110):** confirmed to contain the Token Optimization + Retrieval & RAG subsections (plus /docs module option) — answers drafted below in "Ready-to-paste"
- [ ] **Data Lifecycle (25):** write the pipeline map — upload → first-bytes type detect → normalize (HEIC/EXIF/flatten) → per-session storage → lazy OCR cache → SQLite (strokes/page text/FTS5) → session-ownership checks → retention/deletion policy
- [ ] **Prompt Library (2):** paste the real prompts used to plan/build Notelyzer (SKILL.md working protocol, architecture revision prompts, tracker decision prompts)
- [ ] **Team:** names, roles, skills
- [ ] Final review: every claim matches the plan docs (SKILL.md §8.2 — report honestly)

### AI-Native Build answers proposed on 2026-11-17

**Token Optimization — what we use:**

*Runtime (in the app):*
1. **Cheap-model routing** — fast tier (`gemini-3-flash-preview`) by default, strong tier (`claude-sonnet-5.5`) only on "go deeper", fallback chain (Architecture §3.1)
2. **Sliding-window / context trimming** — current page ±1 page + crop only, never the whole document (§8.1)
3. **App-level answer caching** — hash(crop, prompt) → cached response; repeat questions cost $0 (§8.4). ⚠️ Do NOT check the provider caching boxes (Anthropic/OpenAI/Gemini/DeepSeek) — ours is application-level, not provider prompt caching
4. **Output caps** + per-session rate limiting (§8.4)

*Dev-time (build process):*
5. **Graphify** — graph-based context compression for our coding agent during development; never in app runtime (SKILL.md §7.4)

*Not used (defensible):* LLMLingua-family/Caveman/Codeburn (extra latency pass kills <2s first-token goal), provider prompt caching (small unique payloads → near-zero hit rate), rolling summary (deferred, D3), structured outputs, batching, KV-cache reuse.

**Retrieval & RAG:** select **none** (leave blank per form instruction, D2). Free-text line if available:
> "Whole-document questions use SQLite FTS5 keyword retrieval with direct page injection — deliberately no embeddings or vector index, because 1M-context models make per-page injection cheaper and eliminate all indexing latency (Architecture §8)."

**Live /docs module:** recommended to commit (D4) — now known to sit inside the 110-pt section AND serve as pitch backup + morning stakeholder leave-behind. Scope: static page served by FastAPI, content from plan docs, ≤ half a day.

### Judging format (confirmed from Congress schedule, 2026-11-17)

Idea to Unicorn is judged **on Congress Day via 3 min pitch + 1 min scoring** (~14 teams per panel). The Nov 20 preliminary submission qualifies teams; the pitch is the real test. A rehearsed 3-min pitch script + live demo is a core deliverable — the /docs page (D4) doubles as its live backup material.

### Honest-gap talking points (Architecture §9 — show awareness, don't hide)

- Test strategy not yet defined (§9.2)
- Rate limiting + answer caching are one-line bullets; concrete mechanism pending (§9.2)
- Deployment/demo plan pending; fallback model + recorded fallback demo planned for API-quota failure (§9.2)

</details>

---

## 3. Zero to Launch individual entry

The preliminary asks for a challenge selection, a declared tool stack and one Master Prompt. The education direction is selected for planning. The exact portal challenge and the builder are pending. After submission the entrant can give simple approvals only. The portal accepts no video in either round.

The prompt specifies a fresh product built outside `demo/`. A judge can mark a worked example, ask about that step, try a related exercise, and trace the outcome in a public audit view. The 100-point rubric allocates 60 points to the prompt and product generation, 20 to usability, and 20 to documentation and governance. [Entry requirements and public deliverables](ZERO_TO_LAUNCH.md) · [Prompt text](MASTER_PROMPT.md)

---

## 4. Phase 03 — Congress Day (Dec 26, Daffodil International University)

### November 17 Congress logistics snapshot

The times below apply to the previously circulated Congress agenda. Use the Zero to Launch portal for individual sprint timing.

| Time | Session | Notes for us |
|------|---------|--------------|
| 7:00–8:00 AM | Registration & Networking | Check-in, badges, **demo setup** — arrive early, demo fully working |
| 8:00–8:30 AM | Opening Ceremony | — |
| 8:30–9:00 AM | Disruptive Innovation Showcase Tour | Standout solutions get toured — a polished live demo can get picked |
| 9:00–11:00 AM | Pre-Judging Round & Opportunity Connect | Early reviews + first 1:1 stakeholder meetings |
| 11:00 AM–1:00 PM | Idea to Unicorn — Team Judging (Group 1) | **3 min pitch + 1 min scoring**, ~14 teams/panel |
| 1:00–2:00 PM | Lunch, Prayers & Networking | — |
| 2:00–3:00 PM | Idea to Unicorn — Team Judging (Group 2) & Opportunity Connect | ~7 teams/panel, same format; 1:1 meetings continue |
| Time pending | Zero to Launch synchronized final | The November 28 portal lists a 60-minute sprint and leaves the start time blank. |
| 5:00–5:30 PM | Congress Group Photo | — |
| 5:30–7:30 PM | Closing Ceremony & International AI Builders Awards | Winners announced (both competitions) |

### Preparation

- [ ] **Idea to Unicorn:** Rehearse the three-minute pitch with the accepted team's demo and retain the earlier evidence links for this track.
- [ ] **Zero to Launch:** Confirm the portal challenge and builder, declare the tools, and submit the single prompt. Follow the signed-out checks if invited. [Entry checklist](ZERO_TO_LAUNCH.md)
- [ ] **Congress logistics:** Confirm registration, travel, devices, power and internet access against the latest event notice.

---

## 5. Decision Log (one line each, dated)

| # | Date | Decision |
|---|------|----------|
| D1 | 2026-11-17 | Token optimization stack = **4 techniques only**: cheap-model routing (§3.1), context trimming page ±1 (§8.1), app-level answer caching by hash(crop, prompt) (§8.4), output caps + rate limit (§8.4). Graphify = dev-time agent tool only, never in app runtime (SKILL.md §7.4) |
| D2 | 2026-11-17 | **No RAG / no vector retrieval — by design.** 1M context windows + page-anchored questions + FTS5 keyword search make it unnecessary (§8). Submission RAG section stays blank. Judge answer: "1M context made RAG unnecessary; direct injection is cheaper and latency-free" |
| D3 | 2026-11-17 | **Rolling summary memory — deferred** (owner decision). Instead: history window capped at last N turns (N=6–8) sent with page context. Revisit only if long follow-up chains degrade answers or cost |
| D4 | 2026-11-17 | **Live /docs module — recommended, decision pending.** Effort ≈ half a day: static HTML route on FastAPI, content repackaged from existing plan docs; optional dashboard = daily-cost counter endpoint (§3.2). Everything on it must match reality (no RAG claims, deferred items labeled deferred) |
| D5 | 2026-11-17 | **Proof artifact = demo vertical slice** (owner decision). Working slice: upload → page view → streamed page-anchored chat; fallback if it slips = scripted concept video. Spec lives in `demo/DEMO_PLAN.md` — **demo build progress is tracked there, not in this tracker** |
| D6 | 2026-11-21 | Use the shipped Gemini Live demo and [submission record](PRELIMINARY_SUBMISSION.md) for Phase 01 claims. D1 and D2 describe earlier architecture plans. Report the three verified context-selection methods and leave advanced RAG presets clear for this build. |
| D7 | 2026-11-28 | Freeze `demo/` as Idea to Unicorn evidence. Prepare an individual Zero to Launch prompt for a fresh education product with a cited explanation, comprehension check and public audit trail. Defer inline handwriting solutions. |
| D8 | 2026-12-16 | Adopt the hybrid tutor: Gemini Live remains the main tutor; the fine-tuned local Ollama model only extracts optional terms after uninterrupted answers. Do not use the local model for general tutoring. |
| D9 | 2026-12-16 | Store new uploads and metadata in SQLite using 1 MiB source BLOB chunks. Preserve legacy `pages.json` compatibility and require dry-run validation before the live migration. |
| D10 | 2026-12-16 | Add a deliberately simple email/password login gate using the existing SQLite `users` and `sessions` tables. Keep the current shared workspace; defer per-user ownership, OAuth, recovery, roles, CSRF machinery and throttling. |
| — | 2026-11-13 | Bangla/Banglish voice deferred (already recorded in Architecture §9.1) |

---

## 6. Progress Log (chronological)

- **2026-11-17** — Created this tracker. Token-optimization, RAG and rolling-summary decisions locked (D1–D3). Architecture at v2.4; repo = SKILL.md + 2 plan docs, no code yet. Idea to Unicorn submission due in 3 days.
- **2026-11-17** — Congress Day schedule received (venue: Daffodil International University). Judging formats confirmed: Idea to Unicorn = **3-min pitch + 1-min scoring**; Zero to Launch = **live 1-hour build** with tool declaration, judged on public URLs. Deployment plan upgraded from gap to hard requirement. Tracker sections 3–4 rewritten.
- **2026-11-17** — Nov 20 preliminary submission form structure confirmed: **190 pts / 9 required items** — Story 30 (5 items), Proof 25 (2), AI-Native Build **110**, Data Lifecycle 25, Prompt Library, Team. Phase 01 checklist rewritten around section weights. Open: exact item lists per section, Proof artifact decision, team roster.
- **2026-11-17** — AI-Native Build (110 pts) confirmed to contain the Token Optimization + Retrieval & RAG subsections and the /docs module option. Ready-to-paste answers drafted in tracker §2 from Decisions D1–D4. /docs recommendation upgraded to "commit" (pitch backup + stakeholder leave-behind + section points).
- **2026-11-17** — Demo work delegated to `demo/DEMO_PLAN.md` (Decision D5); per owner request this tracker no longer tracks demo build progress — demo status lives in the demo plan, this tracker tracks only hackathon milestones/submissions.
- **2026-11-21** — Reconciled the Idea to Unicorn scorecard with the demo evidence and saved the preliminary-submission handoff. At the time, the tracker used a provisional November 30 qualifier date.
- **2026-11-28** — Owner confirmed Idea to Unicorn acceptance. The Zero to Launch portal showed an open individual preliminary ending December 1 at 11:59 PM GMT+6, status **Not applied**, and no final start time. Added the prompt and submission checklist.
- **2026-11-30** — Showcase-first Master Prompt rewrite (Nov 29 plan) completed and independently verified: 17/17 prompt-contract tests pass (live smoke skipped, opt-in), prompt = 2,721 words / 19,609 characters (within the 20,000 limit), whitespace clean, no backend/frontend source touched. Work committed with owner approval; the two portal challenge placeholders remain owner-supplied submission inputs, and the live-provider smoke stays owner-gated pending a rotated key.
- **2026-12-16** — Implemented the hybrid tutor and SQLite storage. Added first-question deduplication, optional Ollama term extraction, verified supporting-passage lookup with cancellation, frozen question references, chunked source storage, history/usage persistence, and startup/periodic expiry cleanup. Real Ollama extraction and abstention passed. Current verification: 110 backend tests and 43 frontend tests pass, plus two real Chromium scenarios. The migration dry run found 206 documents and 150 usage rows; no live migration or real Gemini tool round trip has been performed yet.
- **2026-12-16** — Added the simple account login gate using the existing SQLite database. Registration/login/logout/current-user routes, PBKDF2 password hashes, opaque seven-day cookie sessions, protected business routers, login/registration UI and authenticated workspace bootstrap are implemented. Existing shared document, history and usage behavior remains unchanged. Verification: 126 backend tests and 51 frontend tests pass, plus two real Chromium scenarios. The supporting suite still has the same 19 pre-existing prompt-contract failures, which were explicitly left unchanged.
