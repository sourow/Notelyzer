# Notelyzer hackathon scorecard gaps

**Idea to Unicorn · December 10, 2026.** This inventory covers five portal sections. The entrant supplied scores for MCP and fine-tuning, scoring formulas for workflow automation and local inference, and the available storage targets. The repeated MCP block represents one 20-point section. [Submission record](PRELIMINARY_SUBMISSION.md) · [Hybrid tutor proposal](HYBRID_TUTOR.md)

| Portal section | Reported score or point rule | What the team can substantiate today |
|---|---|---|
| MCP usage | **0/20** | No verified server built or used, client, transport, endpoint count, or cross-project reuse in the current inventory. |
| Fine-tuning / adaptation | **Eligible for LoRA credit** | LiquidAI LFM2.5-1.2B-Instruct was adapted with LoRA and merged into a Q4_K_M GGUF. The frozen 26-example benchmark reports 80.77% overall accuracy and 100% abstentions. |
| Workflow automation | **+1 per platform**, up to **4 base points** · **+2 for n8n** | Viewer events automate the tutor workflow. No listed automation platform has a verified execution in the build. |
| Local / on-device LLMs | **Ollama and LFM2.5 verified locally** | Ollama runs `study-evidence:latest` on the laptop. Real endpoint checks return `distributive property` for a named example and `null` for abstention. |
| Storage Targets (portal item 4) | **SQLite implemented for new uploads; legacy files retained for compatibility** | New uploads use SQLite BLOB chunks with transactional metadata, page text, history, and usage. Select **SQLite/Relational** if accepted; retain **Local filesystem** only for legacy artifacts. |

## 1. MCP usage — inventory the team can demonstrate

Keep the portal checkbox **“We built and/or used MCP servers / clients in this build”** clear pending a verifiable entry. The current tutor has FastAPI routes and a Gemini Live WebSocket. The submission also leaves development-time MCP usage unverified. A development client belongs in the inventory if its project-specific tool call can be shown. [Recorded MCP inventory](PRELIMINARY_SUBMISSION.md#4-ai-detail-development-provenance-and-optimization) · [Current provider routing](GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md)

Use one row per distinct server. If the team builds a server and also calls it, record both roles in the same row. Count transport endpoints separately from the tools exposed through them. For a stdio server, record the launch command and mark the network endpoint count as not applicable.

| Server name/version and role (built, used, or both) | Client and use in this build | Transport and endpoint count | Exposed tools and count | Reuse across projects | Judge evidence |
|---|---|---|---|---|---|
| _Add the first verified server here_ | Client name, development or runtime, task performed | Transport, URL path or stdio command, count | Tool names, count, access scope | Project names and links, or “Not demonstrated” | Source/config, tool listing, and one successful call with its result |

**Candidate for the hybrid tutor.** Expose a read-only `find_supporting_passage` tool over MCP. When the student asks where a rule appears, the tutor's MCP client requests evidence and the server returns an exact passage and page number. A Gemini function declaration alone leaves the MCP connection unproven. The demo evidence would be a trace from the tutor's request through the MCP client to the server and back to the cited page. The portal excerpt does not specify how the 20 points are allocated.

## 2. Fine-tuning / adaptation — optional, 5 points

The portal lists LoRA, QLoRA, full fine-tuning, distillation, instruction tuning, and embedding fine-tuning. **Claim LoRA adaptation.** The team trained LiquidAI LFM2.5-1.2B-Instruct for structured educational term extraction, then merged the adapter into a Q4_K_M GGUF. The frozen benchmark reports 80.77% overall accuracy, 9/14 named terms, and 12/12 correct abstentions. Keep the training configuration, dataset splits, and evaluation output linked. [Model instructions](<../AI Model (Fine tuned) for Notelyzer/instructions.md>) · [Training plan](../training/PLAN.md)

If testing later identifies a recurring failure, such as local notes altering equations, that gives the team a concrete training objective. Record the base model/revision, method, dataset source and size, training configuration, resulting checkpoint or adapter, and held-out results against the unmodified model.

## 3. Workflow automation — up to 4 base points, plus the n8n bonus

The portal offers self-hosted n8n, Zapier, Make (Integromat), Apache Airflow, Temporal, Dagster, Prefect, LangGraph, Windmill, and Activepieces. The current watcher reacts to page turns, selections, marks, and speech in application code. No execution record supports selecting a listed platform today. [Workflow provenance](PRELIMINARY_SUBMISSION.md#4-ai-detail-development-provenance-and-optimization)

**A candidate n8n workflow for the written study note.** A completed Gemini turn would trigger a self-hosted workflow on the laptop. It would pass the short transcript and page reference to the local model, then return the worked note to the tutor panel. Interrupted turns would skip the workflow. Save the workflow export and one execution showing the trigger, model call, and returned note for a sample question. Under the supplied formula, that one verified n8n integration would contribute **3 points** (1 platform + 2 bonus).

## 4. Local / on-device LLMs — record real model runs

| Portal field | Available selections |
|---|---|
| Runtimes | Ollama, LM Studio, vLLM, llama.cpp, Apple MLX, GPT4All, Text Generation Inference (TGI), TensorRT-LLM, or a custom runtime |
| Local model families | Kimi (Moonshot), DeepSeek (R1, V3, Coder), GLM (ChatGLM, GLM-4), Llama 3 / 3.1 / 3.2, Qwen 2 / 2.5, Mistral / Mixtral, Phi-3 / Phi-4, Gemma 2, Yi, or a custom model |

**Verified first run.** Ollama serves the LoRA-merged LiquidAI LFM2.5-1.2B-Instruct Q4_K_M GGUF as `study-evidence:latest` on the i5-1235U laptop. A real `/api/tutor/term-hint` call returns `distributive property` for a named example and `null` for abstention. The frozen test run reports 80.77% overall accuracy and a 2.914-second median local request time on this Ollama setup. Record the runtime/version, model file and quantization, device, sample input/output pair, and elapsed time. [Model instructions](<../AI Model (Fine tuned) for Notelyzer/instructions.md>) · [Architecture and example](HYBRID_TUTOR.md#what-the-student-experiences)

| Conditional scoring example | Calculation |
|---|---:|
| One verified llama.cpp run with one accepted custom model | 1 runtime + 2 model = **3** |
| One verified Ollama run with one accepted custom model | 1 runtime + 2 Ollama bonus + 2 model = **5** |

These are alternative runtime scenarios. Record both runtimes only if the team independently runs and demonstrates each. Running one model twice still gives one distinct model entry.

## 5. Storage Targets (portal item 4)

**Current portal entry.** Select **SQLite / Relational** if accepted; otherwise enter **Local filesystem** for legacy artifacts. New uploads store document metadata, extracted page text, and original bytes as 1 MiB chunks in `backend/data/notelyzer.db`. Tutor history and usage are persisted in SQLite, while older `pages.json` and `usage.jsonl` artifacts remain only for migration compatibility. [Upload code](../backend/service/document_service.py) · [Document repository](../backend/service/document_repository.py) · [Usage logger](../backend/service/usage_logger.py) · [Tutor history](../backend/controller/tutor_controller.py) · [Archived portal entry](PRELIMINARY_SUBMISSION.md#3-data-lifecycle--engineering)

| Portal target | Examples shown in the portal | Evidence in the shipped tutor |
|---|---|---|
| Relational | Postgres, MySQL | SQLite is implemented for documents, source chunks, extracted pages, tutor history, and usage. Legacy page metadata may also be read from files during migration. |
| NoSQL | Mongo, Dynamo, Firestore | The backend reads and writes ordinary JSON files on disk. |
| Vector DB | pgvector, Pinecone, Weaviate | The viewer selects evidence by page, text selection, and mark geometry. |
| Object Storage | S3, R2, GCS | The backend serves uploaded PDF and image files from its filesystem. |
| Data Warehouse | BigQuery, Snowflake, DuckDB | The usage endpoint aggregates a local JSONL log. |
| Lakehouse | Delta, Iceberg, Hudi | The document pipeline writes source files and per-document metadata. No lakehouse tables are evidenced. |
| Graph DB | Neo4j, ArangoDB | The deployed tutor has no recorded graph database integration. |
| Cache / KV | Redis, Memcached | The HTTP tutor keeps recent turns in a Python dictionary inside the server process. |

**Implemented relational storage.** SQLite now stores uploaded source bytes in 1 MiB chunks, extracted page text, tutor history, and usage records. A judge can upload a PDF, restart the app, and retrieve exact passages from another page through `POST /api/documents/{id}/supporting-passage`. Name SQLite explicitly if the portal accepts it. [Storage and search design](AI_Study_Workspace_Project_Architecture.md#81-large-documents--search)

## What to demonstrate first

The local model run and SQLite migration path are now demonstrated. The remaining external evidence is a real constrained Gemini `find_supporting_passage` call and deployed HTTPS verification. The dry-run migration found 206 documents and 150 usage rows, but no live migration has been run. Preserve the real-versus-simulated distinction in the submission and keep original uploads as backups.
