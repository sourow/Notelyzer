# Notelyzer preliminary submission record

**Event:** Idea to Unicorn · **Record updated:** November 21, 2026 (Asia/Dhaka) · **Demo revision:** [`d315c7f`](https://github.com/sourow/Notelyzer/commit/d315c7f1f8a10068dc6375a27dca4f3cc92586a3)

**Archive update, November 28, 2026.** The owner confirmed acceptance of the Idea to Unicorn preliminary. This record preserves the November 21 snapshot and the evidence for that team entry. Its video, 190-point scorecard and four development prompts belong to Idea to Unicorn. The individual Zero to Launch entry has its own rules and prompt. [Current tracker](HACKATHON_PROGRESS.md) · [Zero to Launch checklist](ZERO_TO_LAUNCH.md)

Below, **Portal snapshot** means the owner pasted a score or field state from the form. **Draft** identifies first-person wording prepared for the form. The prototype at the revision above supplies the technical evidence.

## 1. Resume here

| Item | Last known state | What to recover or verify |
|---|---|---|
| Project name | Notelyzer. Name field scored 1/1. | Confirm capitalization when reviewing the portal. |
| Elevator pitch / public summary | Filled, 279 characters (2/2) and 536 characters (3/3). | Copy the exact submitted wording here. Only counts were shared. |
| Domain / challenge | Both selected, 1/1 each. | Copy the selected labels from the portal. |
| Problem / solution | Problem 452 characters (5/10). Solution 1,339 characters (10/10). | Recover both saved answers. A longer problem draft appears below. |
| Team | Team roster and roles were not shared in this conversation. | Recover from the team section. |
| YouTube / live demo | Both URLs were marked valid, 10/10 and 1/1. | Copy the actual watch URL and live URL from the portal. Neither URL appeared in the conversation. |
| GitHub / other links | GitHub, Figma and other links were empty at the snapshot. | Add the repo and the three evidence links in §8. Add Figma only if a real design exists. |
| Prompt library | Initially 0 prompts. A later screen showed **1 Untitled Prompt**, category Other. | Check what was saved, then use the four entries in §7. |
| Final submission | No portal receipt or final score was shared. | Verify saved entries and submission status in the portal. |

**Highest-value recoverable gaps at the snapshot:** GitHub link (0/2), development prompt library (0/5 at scoring time), RAG architecture details (0/5), and empty data-source, acquisition, storage and visualization descriptions. Custom tools may or may not count toward preset checkbox scores. Save and reopen the section to confirm.

### Problem statement — longer draft

> When I study a PDF, the hardest question to ask is often the shortest one: “Why did they do this here?” On the page, “this” is obvious because I’m pointing to a symbol, a sentence, or the transition between two lines of math. In a separate chat window, that reference disappears. I have to copy the text, describe the location, or take a screenshot before I can ask the actual question. Copying is especially awkward when the important detail is part of a diagram or scanned page. A push-to-talk interface adds another interruption because I have to stop writing to send each turn. I wanted students to be able to keep their attention on the page, point naturally, and ask a follow-up while the explanation is still in progress.

**Product in one sentence, for orientation:** A student opens a PDF, starts one call, selects text or circles a formula, and asks about it aloud. Gemini answers beside the document while the mic stays open for interruptions and follow-ups. A silent mark gives the tutor context and lets the student keep writing.

## 2. Data & AI Provenance and Tooling & IDE

| Form field | Answer |
|---|---|
| Data sources | I use student-uploaded PDFs and images, extracted page text, text selections, pen and highlighter marks, typed questions, and microphone audio. Gemini supplies the answer audio and transcript. The reference material comes from the student's document. |
| AI models in the product | Google Gemini 3.8 Live (`gemini-3.8-live`) handles spoken and typed questions, page images, marked regions, and spoken replies in one session. |
| Responsible AI practices | I instruct the tutor to ground answers in the current document. Students can compare the answer transcript with the source. Microphone access requires permission and End call releases it. Relevant audio and document context are sent to Google. A permanent key stays on the backend, which issues a one-use browser token. |
| IDE / editor | Visual Studio Code was the editor identified in the draft. The scorecard showed an editor was entered; confirm its exact display label in the portal. |
| Deployment | Render Web Service connected to GitHub, running FastAPI with Uvicorn and serving the browser frontend on the same origin. |
| Frameworks & libraries | Python, FastAPI, Pydantic, Uvicorn, PyMuPDF, HTTPX, JavaScript ES modules, PDF.js, KaTeX, Canvas, Web Audio, AudioWorklet, WebSocket, and pytest. |
| Context / memory files | [Project architecture](AI_Study_Workspace_Project_Architecture.md), [document watcher spec](DOCUMENT_WATCHER_SPEC.md), [demo README](../demo/README.md), and [demo recording script](../demo/DEMO_SCRIPT.md). |

## 3. Data lifecycle & engineering

These are the choices supported by the shipped demo. Where the form provides an **Other** field, enter the name and click **Add** so the selection is saved.

| Section | Select / enter |
|---|---|
| 1. Data sources | **Internal (own DB / app data)** for workspace events, **External APIs** for Gemini responses, **User Uploads / Bulk Import** for documents, and **IoT / Sensor / Streaming** for microphone input. |
| 2. Acquisition methods | **Bulk Upload** for one-file-at-a-time PDF/image intake, and **API Pull / SDK integrations** for Gemini. The live path sends speech directly. An output transcript is the tutor's answer. |
| 3. Formats | **PDF, Images, Audio, JSON**. JSONL also exists in the legacy usage logger if the question covers the whole repository. |
| 4. Storage targets | Custom **Local filesystem** if offered. None of the relational, NoSQL, object-storage, vector, graph, warehouse, lakehouse or KV database presets match the demo. |
| 5. Visualization | Custom entries **PDF.js**, **HTML Canvas**, and **KaTeX**. |
| 6. Insights | **LLM Inference / RAG over data**, **Clustering / Segmentation** for geometric stroke grouping, and **Rule Engine / Heuristics (non-AI)**. |
| Local environment tunneling | Leave all tool boxes clear. Render serves the public deployment directly. |

### Sources, acquisition, parsing and storage

| Field | Paste-ready wording |
|---|---|
| Specific data sources | Students upload PDFs or PNG, JPEG, and WebP images. The workspace captures page changes, selections, strokes, typed questions, and microphone audio. Gemini Live returns speech and an answer transcript. |
| Acquisition details | I accept one file through the upload UI. FastAPI validates the upload and PyMuPDF extracts embedded text page by page. In a call, selecting a passage or finishing a mark shares it automatically. For scanned pages the model receives a rendered image. |
| Scrapers / crawlers | None. Students supply the documents directly. Chrome and Edge are used for testing the app. |
| MCP servers for data access | None in the deployed document pipeline. The backend uses HTTPS and the browser uses the Gemini Live WebSocket. |
| Parsers | PyMuPDF extracts embedded PDF text. PDF.js renders the document and provides the selectable text layer. |
| Formatters / converters | Canvas merges document pixels and ink into JPEG crops. An AudioWorklet converts microphone samples to little-endian, 16-bit PCM for streaming. |
| Cleaning & enrichment | I check file signatures and size, reject corrupt or encrypted PDFs, normalize stroke coordinates, group nearby strokes, filter tiny marks, and skip repeated selections. Overlapping PDF spans supply the text beneath a mark. |
| Schema validation | FastAPI and Pydantic validate structured fields on backend routes. Upload handlers check file type and size. Tests exercise upload failures and the live-token response contract. |
| Storage details | Each upload gets a document ID and a directory containing the source file and a `pages.json` sidecar with page numbers and extracted text. Current selections and ink live in browser memory. Files on the free Render instance are ephemeral and can disappear on restart or redeployment. |

### Visualization, insights, pipelines and distribution

| Field | Paste-ready wording |
|---|---|
| Visualization details | PDF.js displays selectable pages. A canvas overlay shows pen and highlighter strokes. The tutor panel shows the spoken answer transcript as it arrives and KaTeX renders supported math. |
| Dashboards & reports | My main user view is the interactive document workspace and tutor transcript. The older tutor HTTP routes expose aggregate request and token counts through `/api/usage`. There are no scheduled reports. |
| AI / ML details | I use pretrained Gemini 3.8 Live. It receives page text, a page image, the current selection or marked region, and the student's question. I evaluated the interaction manually and with regression tests. I have no labeled benchmark for answer accuracy. |
| Non-AI analytics | Geometric proximity groups pen strokes; size thresholds filter accidents; rectangle intersections identify text under a mark. The older usage endpoint aggregates request counts, tokens and estimated costs for its own routes. |
| Insights delivery | The student hears a spoken answer and sees its transcript beside the PDF. They can interrupt, refer to a new mark, or change pages while the call stays open. |
| Orchestration | FastAPI handles uploads and page-text extraction. JavaScript coordinates PDF rendering, workspace events, microphone capture, and the live tutor session. |
| Scheduling / triggers | Upload triggers extraction. Page navigation refreshes context. Selections and finished marks share evidence. A spoken or typed question, or an Explain click, requests an answer. |
| Streaming / real-time | A direct browser-to-Gemini WebSocket carries microphone audio in 40 ms PCM packets. The client schedules incoming audio for playback and displays transcript updates. An interruption clears queued playback. |
| Outbound APIs | FastAPI requests a short-lived token from Google over HTTPS. The browser presents it to Gemini Live. The app exposes document upload and retrieval, health and live-token REST routes, with interactive FastAPI documentation at `/docs`. |
| Webhooks & exports | Results are delivered in the workspace as speech and transcript. The demo has no outbound webhooks or scheduled file exports. |
| Embeddings / model serving | Google hosts Gemini inference. The app supplies page text and images directly. Embeddings and a self-hosted inference endpoint are unnecessary for this lookup. |

### Open source, quality and governance

| Field | Paste-ready wording |
|---|---|
| Open-source data stack | FastAPI, Pydantic and Uvicorn serve and validate HTTP requests. PyMuPDF extracts page text, PDF.js renders it, KaTeX displays math, HTTPX obtains tokens, and pytest runs regression tests. |
| Data quality | Upload checks cover file signatures, size, encrypted PDFs, and corrupt PDFs. In the last reported run, 65 tests passed. Browser checks exercised rendered PDFs, automatic mark and selection sharing, page changes, interruptions, and microphone cleanup. |
| Privacy & compliance | The student grants mic permission and can end capture. The server holds the permanent key and issues short-lived, single-use tokens. Relevant document content and voice input go to Google. The demo stores the uploaded source file on the host. User accounts, automatic PII redaction and formal compliance certification were not part of the submission evidence. |
| Lineage & observability | The document ID connects an upload to its page metadata. Current page and mark coordinates connect the tutor's context to the source. `/api/health` reports backend availability. `/api/usage` reports legacy requests only; it does not measure Gemini Live consumption. |
| Cost & performance | I bound the page-text window, resize page and crop images, avoid resending unchanged selections, and enable sliding-window context compression. One session carries the student's input and the tutor's spoken answer. |
| Other data stack notes | Sharing context and requesting an answer are separate events. I can circle an equation without triggering an explanation, finish writing, then ask about that exact mark. |
| Tunneling usage notes | The deployment is a Render Web Service connected to GitHub. Judges use its public HTTPS URL. A local tunnel was not used. |

## 4. AI detail, development provenance and optimization

### How and why I used these models

> I used ChatGPT to work through the idea and architecture. I used GLM 5.3 Flash in OpenCode to build the first working version of Notelyzer, then Gemini 3.8 Flash to plan how the watcher should follow PDF selections and pen marks. I used OpenAI Codex to connect the watcher to a continuous voice session and test page changes, interruptions, and microphone cleanup. For the deployed tutor I chose Gemini 3.8 Live so I could circle an equation, ask “Why does this step work?”, and get a spoken answer in the same conversation.

These are the owner's five reported uses. OpenCode is the development tool that hosted GLM. The five entries describe the overall build; the browser demo uses one inference model. The existing OpenRouter HTTP routes are legacy interfaces.

| AI field | Answer / checkbox guidance |
|---|---|
| Prompt usage / strategy | I used role prompting with a short system instruction defining a PDF tutor. The app labels the current page, selected passage, and recent mark so “this” has a concrete referent. An important iteration was teaching the tutor to stay silent while the student writes. The prompt is versioned alongside its context-building code in Git. |
| Token optimization | I send the current page and up to one neighboring page on each side, limited to 16,000 characters per page. Visual evidence is a JPEG page image or crop with a longest edge of up to 1,600 pixels. I debounce selection changes and suppress repeats. Sending small PCM packets and reusing one live session avoids a separate transcribe → answer → synthesize chain per question. Gemini sliding-window compression handles longer sessions. |
| Token optimization tools & methods | Check **Sliding-window / context trimming**. An Other entry can describe resized crops and exact repeat suppression. The owner said **Graphify is planned for later development use**. The snapshot showed two selections but did not identify the second. Packetizing a microphone stream is different from batching model requests; suppressing identical selections is different from semantic deduplication. |
| Open-source tools & libraries | I used OpenCode during development; the application uses PyMuPDF, PDF.js, FastAPI, Pydantic, Uvicorn, HTTPX, KaTeX and pytest. |
| Agent frameworks & orchestration | I wrote event-driven orchestration in JavaScript and FastAPI. One tutor model handles the conversation. OpenCode and Codex assisted with development. No named multi-agent framework was established for the running app. |
| Fine-tuning / adaptation | I used pretrained Gemini 3.8 Live with its original weights. I adapted its behavior through the tutor instruction and the page, selection and mark supplied as inference context. |
| Evaluation & quality measurement | I manually tried questions about a selected passage and a mark. The key checker separately opened a real Gemini Live session. Automated tests checked software behavior with a simulated provider and test microphone in real browsers. There was no formal retrieval or answer-accuracy benchmark. |
| Guardrails, safety & privacy | I ask the tutor to stay grounded in document context, keep replies concise, and wait for questions. The student can inspect the transcript against the PDF, interrupt, and end capture. The backend validates uploads and keeps the long-lived key server-side. |
| Frontend AI / visual builders | OpenCode with GLM helped build the first interface; Codex connected the live interactions. If free text accepts coding tools, use those names. Leave preset visual builders clear unless actually used. The percentage of AI-authored UI code was not measured. |
| Workflow automation | Page navigation, selection changes, finished marks and speech activity trigger the application workflow. No use of n8n, Zapier, Airflow, LangGraph or another external workflow platform was identified. |
| Local / on-device models | The deployed tutor uses hosted Gemini. Using GLM in OpenCode does not establish local inference. No local runtime, hardware configuration, quantization or on-device weights were reported. |
| MCP inventory, clients, tools, permissions, transports and reuse | No MCP server or client was identified in the deployed application. No specific development-time MCP server, tool, transport or permission inventory was supplied. Leave the MCP usage checkbox clear unless the owner can identify and verify an actual integration. |
| Agentic frameworks used | No listed runtime framework was established. Coding agents used to build the app belong under development tooling. |
| AI-DLC frameworks and process | Custom entry proposed: **Custom spec-driven development workflow**. I planned with ChatGPT, built the first version using OpenCode and GLM, planned the watcher with Gemini Flash, and integrated and verified live voice with Codex. Architecture notes, a watcher spec, a demo script, regression checks and a manual rehearsal preserve the decisions. The snapshot shows one selection without revealing its label. |
| Other AI notes | My acceptance check was deliberately concrete: select a sentence, ask about it, circle something new, and ask a follow-up without closing the mic. |

### Runtime tutor instruction

This is the shipped system prompt. The portal's **Prompt Library** asks for development prompts, which are recorded separately in §7.

> You are the student's PDF tutor. Explain the current page, selection or most recent mark when asked. Workspace updates are reference material. Wait silently for a question. Ground answers in the document and keep spoken replies concise.

[Live token and system instruction](../demo/backend/controller/voice_controller.py)

## 5. Retrieval & RAG

**Preset choices:** Leave them clear for this revision. Supported free-text entry: **Page-window retrieval with selection and pen-mark context**. If the form allows multiple custom entries, the three mechanisms below can replace that combined entry. The scorecard did not establish whether custom entries earn preset points.

| Custom technique | Implementation evidence |
|---|---|
| Page-window retrieval | I select page text using the current page number and its immediate neighbors. [Viewer](../demo/frontend/assets/js/document-viewer.js) |
| User-selected passage retrieval | The PDF text layer supplies the exact passage the student selects. The live session receives selection updates. [Voice controls](../demo/frontend/assets/js/voice-controls.js) |
| Spatial retrieval from PDF annotations | I group nearby strokes, compute their bounds, find overlapping text spans, and crop a composite image of the document and ink. [Watcher](../demo/frontend/assets/js/watcher.js) |

**RAG architecture details — paste:** I use the student's position in the PDF to find the evidence for an answer. PyMuPDF extracts text page by page. The current page, its neighboring text window, the selected passage, and any marked region are sent into the same live session. The lookup uses page numbers and geometry. A selected phrase anchors “What does this mean?”; an image crop preserves the layout of a circled formula or diagram.

**Boundaries:** No embedding index, vector DB, semantic chunking, Anthropic-style contextual retrieval, hybrid search, reranking, knowledge graph, query rewriting, Self-RAG or corrective retrieval was implemented. SQLite FTS5 appears in the architecture plan as a later whole-document search feature. A possible future experiment discussed was finding and citing an answer on page 8 while the student is on page 1; it was not part of the tested demo.

## 6. Portal scorecard checkpoints

This is a recovery list for the shared rubric, not a total score or a claim of final submission. Several rubric rows score the same field twice.

| Area | What the pasted scorecard showed |
|---|---|
| Data lifecycle | Overall filled 5/5. Parsing dimensions 4/4, formats 4/4, source types 4/5, acquisition selections 2, ML methods 3/4. Storage targets and visualization tools both showed 0 selected. Data-source details, acquisition details, storage details, visualization details, dashboards, scraper, MCP and tunneling notes were empty. |
| Completed data narratives | AI/ML, non-AI analytics, delivery, orchestration, triggers, streaming, outbound APIs, exports, model serving, open-source stack, data quality, privacy, lineage, cost/performance and other notes were populated. §3 preserves the corresponding wording. |
| Data infrastructure bonuses | Graph DB, vector DB, lakehouse/warehouse, advanced scraper methods and tunneling scored zero. The shipped architecture does not support claiming these for points. |
| AI narratives | Prompt usage 10/10, token optimization 10/10, model usage 15/15, commentary 5/5, evaluation 3/3, guardrails 3/3. Agent/orchestration, visual-builder notes and open-source tooling text were filled. |
| AI tools | Five LLM entries in one rubric row and one selected model in another. Two token-method selections and one AI-DLC selection were reported. Retrieval techniques, RAG details, visual builders, workflow tools, local models/runtimes, MCP transports and agent frameworks showed zero or empty. Fine-tuning, workflow notes, MCP inventory, local hardware and other AI notes were empty. |
| Build provenance | IDE/editor, frameworks, deployment method and context/memory files were populated. MCP disclosure, server list, tools and permissions were empty. The prompt-library count later moved from zero to one untitled entry. |
| Proof and links | YouTube marked valid (10/10); live link valid (1/1); GitHub absent (0/2); Figma absent (0/1); other links absent (0/3). |

## 7. Prompt Library — four development entries

These are the **owner's preferred, lightly polished versions** of the development requests. Use **Other** if the suggested category is unavailable. The form was marked *Team Only*. Leave *Mark as proprietary* unchecked unless the owner wants that additional restriction.

### 1. Check what needs to change for live voice

**Category:** Planning

**Prompt Text**

> Can you check the demo folder and the architecture plan first? I want to know which files we need to change so I can talk without tapping the mic again. Check the watcher too because I think there’s a gap there.

**Output Summary:** I got a file-by-file plan showing where the mic waited for a second tap, how the watcher captured a mark, and where to connect both to the same Gemini Live session.

### 2. Work out what happens when I mark the PDF

**Category:** UX Design

**Prompt Text**

> So if I select some text, do I still need to tap a button? What if I just circle something on the PDF and keep writing? I want the AI to see what I marked and wait until I ask about it.

**Output Summary:** I settled on a simple interaction: selecting text or finishing a mark shares it automatically. If I keep writing, the tutor stays quiet. When I ask “What does this mean?”, it can answer using what I just pointed at.

### 3. Build the hands-free PDF tutor

**Category:** Implementation

**Prompt Text**

> Okay, implement this as planned. Do it carefully and check it a second time to make sure you haven’t introduced any bugs. I should be able to ask about one mark, then another, without closing the mic.

**Output Summary:** I got a working demo where I could keep the mic open, ask about a passage, and interrupt the tutor with a follow-up. Browser tests checked selection sharing, pen marks, and releasing the mic after hang-up. The full suite passed 65 tests.

### 4. Test if my Gemini key works

**Category:** Testing

**Prompt Text**

> First, how do I know if the key is working? Can you write a simple test program and run it to see if it connects to Gemini 3.8 Live? Just show me if it worked.

**Output Summary:** I got a small checker I could run before the demo. It confirmed that Google accepted my key, issued a token, and opened a real Gemini Live session without printing the key.

## 8. Links, deployment and demo evidence

| Portal slot | URL or recovery note |
|---|---|
| GitHub repo | [sourow/Notelyzer](https://github.com/sourow/Notelyzer) |
| YouTube | **Recover the exact watch URL from the portal.** Suggested title: *Notelyzer \| Live AI PDF Tutor Demo*. Unlisted was recommended unless the rules require Public. |
| Live demo | **Recover the exact HTTPS URL from the portal or Render dashboard.** Render serves both frontend and backend. |
| Figma | No design URL was provided. |
| Other link 1 | [Project architecture at demo commit](https://github.com/sourow/Notelyzer/blob/d315c7f/plan/AI_Study_Workspace_Project_Architecture.md) |
| Other link 2 | [Document watcher specification](https://github.com/sourow/Notelyzer/blob/d315c7f/plan/DOCUMENT_WATCHER_SPEC.md) |
| Other link 3 | [Browser regression scenario](https://github.com/sourow/Notelyzer/blob/d315c7f/demo/backend/tests/live_browser.js) |

**Suggested video description:** Notelyzer lets you talk to an AI tutor while reading a PDF. Select a passage or circle an equation, ask about it aloud, and hear an explanation while the microphone stays open for follow-up questions. Try the live demo: [insert the verified Render URL].

**Render settings recorded in the conversation:** Web Service named `Notelyzer`, GitHub branch `main`, Python 3, Oregon (US West), Free instance, root directory `demo/`. Build with `pip install -r backend/requirements.txt`. Start with `python -m uvicorn app:app --app-dir backend --host 0.0.0.0 --port $PORT`. The required environment variable is `GEMINI_API_KEY`; its value belongs in the secret settings.

**Verification evidence from this session:**

- The backend test suite passed **65 tests**, with the browser regression run using Chrome and Edge, a real rendered PDF, a simulated microphone and a simulated Gemini connection. It covered automatic selection/mark sharing, interruption, page changes, permission failures and cleanup. [Browser harness](../demo/backend/tests/test_live_browser.py)
- A separate real-provider check reported that Google accepted the key, issued a token, and accepted a `gemini-3.8-live` session. From the repo root, run `node demo/backend/check_gemini_key.mjs` to repeat it. [Key checker](../demo/backend/check_gemini_key.mjs)
- The owner confirmed the demo worked locally. The pasted Render excerpt showed dependencies downloading, and the portal later accepted a live URL. To verify the public judge experience, open that URL in a signed-out window, check `/api/health`, upload a small PDF, start a call, ask about a selection, then interrupt with a question about a new mark. Check YouTube playback in the same signed-out window and listen for both voices. [Demo script](../demo/DEMO_SCRIPT.md)
