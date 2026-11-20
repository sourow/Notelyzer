# Notelyzer — Hackathon Progress Tracker

> **Purpose:** Single live file for hackathon phases, deadlines, decisions and progress.
> Update at every milestone, decision and submission (per SKILL.md §7.2). Dated entries only — never delete history.
>
> **Last updated:** 2026-11-21 (Asia/Dhaka). The [preliminary submission record](PRELIMINARY_SUBMISSION.md) holds the form answers, portal snapshot, prompt library and evidence links.

---

## 1. Milestones & Countdown (as of 2026-11-21)

| # | Phase | Window | Deadline | Days left | Status |
|---|-------|--------|----------|----------:|--------|
| 01 | Idea to Unicorn — Preliminary Submission | Jul 1 → Nov 20, 2026 | **Nov 20, 2026** | Deadline passed | Demo shipped. Final portal submission unconfirmed. |
| 02 | Zero to Launch — Preliminary Submission | Nov 20 → Nov 30, 2026 | Nov 30, 2026 | 9 | Window open. Confirm qualifier requirements. |
| 03 | Congress Day | Dec 26, 2026 | Dec 26, 2026 | 35 | Pitch and live-build rehearsals pending. |

> Recompute the "days left" column every time this file is touched.

---

## 2. Phase 01 — Idea to Unicorn (submission due Nov 20)

### Status on 2026-11-21

- **Demo evidence.** The owner confirmed the hands-free PDF tutor worked locally. The verified build passed 65 tests, including browser checks with a simulated Gemini connection. A separate check opened a real Gemini 3.8 Live session. [Demo commit](https://github.com/sourow/Notelyzer/commit/d315c7f1f8a10068dc6375a27dca4f3cc92586a3)
- **Portal evidence.** The scorecard recognized the YouTube and live-demo URLs. GitHub was empty in that snapshot. A later screen showed one untitled prompt; four development entries are drafted. The final receipt and final score still need confirmation. [Submission handoff](PRELIMINARY_SUBMISSION.md#1-resume-here)
- **Retrieval and optimization claims.** The shipped demo selects evidence by page window, exact text selection, and spatial lookup under a pen mark. Use these as custom retrieval descriptions. The supported optimization preset is sliding-window/context trimming. Whole-document FTS5 search and Graphify remain future work. [Retrieval evidence](PRELIMINARY_SUBMISSION.md#5-retrieval--rag)

**Next check:** Open the portal and record the submission status, exact judge links, and saved prompt entries. Verify the video and the Render demo in a signed-out browser. [Demo verification steps](PRELIMINARY_SUBMISSION.md#8-links-deployment-and-demo-evidence)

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

## 3. Phase 02 — Zero to Launch (Nov 20 → Nov 30)

**2026-11-21:** Confirm what the November 30 qualifier requires before reusing Phase 01 materials. The Render settings, browser checks and demo script are available for rehearsal. The one-hour timed build is still pending.

**Format confirmed:** Zero to Launch is a **live 1-hour build on Congress Day** — one master prompt, 500 finalists building simultaneously, judged on **publicly accessible** submissions (see §4). The Nov 30 preliminary submission is presumably the qualifier to become a finalist.

- [ ] Confirm exact qualifier requirements of the Nov 30 preliminary submission
- [ ] Confirm finalist rules: tool declaration list, allowed tools, internet policy
- [ ] Draft the tool declaration in advance (OpenRouter API, FastAPI, PDF.js, KaTeX, coding agent, Graphify — see §4)
- [ ] Implementation begins — priority order TBD from Architecture doc
- [ ] Deployment plan: **public URL is a hard requirement** — judges only see deployed submissions at 4:30 PM; pick hosting and rehearse deploy end-to-end (Architecture §9.2 gap becomes a deadline item)
- [ ] Demo preparation: recorded fallback demo in case API key hits quota mid-demo (§9.2)
- [ ] Minimum test set per SKILL.md §4 (crop pipeline, multipart contracts, one e2e smoke test — §9.2)

---

## 4. Phase 03 — Congress Day (Dec 26, Daffodil International University)

### Schedule

| Time | Session | Notes for us |
|------|---------|--------------|
| 7:00–8:00 AM | Registration & Networking | Check-in, badges, **demo setup** — arrive early, demo fully working |
| 8:00–8:30 AM | Opening Ceremony | — |
| 8:30–9:00 AM | Disruptive Innovation Showcase Tour | Standout solutions get toured — a polished live demo can get picked |
| 9:00–11:00 AM | Pre-Judging Round & Opportunity Connect | Early reviews + first 1:1 stakeholder meetings |
| 11:00 AM–1:00 PM | Idea to Unicorn — Team Judging (Group 1) | **3 min pitch + 1 min scoring**, ~14 teams/panel |
| 1:00–2:00 PM | Lunch, Prayers & Networking | — |
| 2:00–3:00 PM | Idea to Unicorn — Team Judging (Group 2) & Opportunity Connect | ~7 teams/panel, same format; 1:1 meetings continue |
| 3:00–3:15 PM | Zero to Launch — Reporting & Check-In | Finalist verification, **tool declaration**, device & internet check |
| 3:15–3:30 PM | Zero to Launch — Preparation | Configure tools — **no build yet** |
| 3:30–4:30 PM | Zero to Launch — Live Build | **One hour, one master prompt**, 500 finalists build simultaneously |
| 4:30–5:00 PM | Zero to Launch — Judging & Public Review | Judges review **publicly accessible** submissions |
| 5:00–5:30 PM | Congress Group Photo | — |
| 5:30–7:30 PM | Closing Ceremony & International AI Builders Awards | Winners announced (both competitions) |

### What the schedule changes for preparation

- **Idea to Unicorn is pitch-judged, not repo-judged.** 3-min pitch is tight: rehearse it word-for-word, with the live demo as backdrop and the /docs page as backup if the demo fails.
- **Zero to Launch stack must survive 1 hour.** Our no-build-step stack (vanilla JS + FastAPI) is ideal — nothing to compile. Practice run needed: template repo + `.env` ready before 3:15 PM, deploy to public URL within the hour.
- **Tool declaration (3:00–3:15 PM) must be decided in advance.** Declare agent-assisted coding openly — this is an AI-builders event; hiding it is the only losing move.
- **Public URL by 4:30 PM is non-negotiable.** Rehearse the full deploy path before Congress Day; a localhost demo scores zero in this format.

### Phase 03 checklist

- [ ] Dress rehearsal: 3-min pitch timed, demo rehearsed on event-like internet
- [ ] Backup plan: recorded demo + /docs page if live demo fails
- [ ] Zero to Launch practice build: one full 1-hour run against a mock prompt, deployed to public URL
- [ ] Travel/logistics: devices, internet backup (mobile hotspot), power bank, printed pitch notes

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
| — | 2026-11-13 | Bangla/Banglish voice deferred (already recorded in Architecture §9.1) |

---

## 6. Progress Log (chronological)

- **2026-11-17** — Created this tracker. Token-optimization, RAG and rolling-summary decisions locked (D1–D3). Architecture at v2.4; repo = SKILL.md + 2 plan docs, no code yet. Idea to Unicorn submission due in 3 days.
- **2026-11-17** — Congress Day schedule received (venue: Daffodil International University). Judging formats confirmed: Idea to Unicorn = **3-min pitch + 1-min scoring**; Zero to Launch = **live 1-hour build** with tool declaration, judged on public URLs. Deployment plan upgraded from gap to hard requirement. Tracker sections 3–4 rewritten.
- **2026-11-17** — Nov 20 preliminary submission form structure confirmed: **190 pts / 9 required items** — Story 30 (5 items), Proof 25 (2), AI-Native Build **110**, Data Lifecycle 25, Prompt Library, Team. Phase 01 checklist rewritten around section weights. Open: exact item lists per section, Proof artifact decision, team roster.
- **2026-11-17** — AI-Native Build (110 pts) confirmed to contain the Token Optimization + Retrieval & RAG subsections and the /docs module option. Ready-to-paste answers drafted in tracker §2 from Decisions D1–D4. /docs recommendation upgraded to "commit" (pitch backup + stakeholder leave-behind + section points).
- **2026-11-17** — Demo work delegated to `demo/DEMO_PLAN.md` (Decision D5); per owner request this tracker no longer tracks demo build progress — demo status lives in the demo plan, this tracker tracks only hackathon milestones/submissions.
- **2026-11-21** — Reconciled the Idea to Unicorn scorecard with the demo evidence and saved the preliminary-submission handoff. The next tracked deadline is the Zero to Launch qualifier on November 30.
