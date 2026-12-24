# Notelyzer Local LLM: Current Training, Next Training Plan, Data Examples & Codebase Blueprint

This document explains:
1. **What Notelyzer's local LLM is currently trained for** (model, prompt, dataset splits, LoRA hyperparameters, quantization, benchmarks, and runtime integration).
2. **What new training is needed** to add **persistent conversation memory (summarization)** stored in SQLite—and why the existing fine-tuned weights cannot do summarization as-is.
3. **What exact training examples and schemas we need** (categories, counts, JSONL format, concrete examples, and anti-leakage/anti-hallucination rules).
4. **Every single file needed across `training/`, `backend/`, `frontend/`, and `plan/`** to train, evaluate, serve, and integrate conversation memory into Notelyzer.

> **Workspace note:** `training/` is currently marked deleted in the local git working tree (still intact in git `HEAD`), while [backend/service/term_helper.py](../../backend/service/term_helper.py) dynamically loads `training/corpus.py` at runtime. Before running training or `LOCAL_TERM_HELPER_ENABLED=1`, restore `training/` (e.g., `git checkout HEAD -- training`).

---

## 1. What the Local LLM Is Currently Trained For

### 1.1 Exact Purpose & Runtime Role
Notelyzer's local model (`study-evidence:latest`) is a **single-task, verbatim subject-term extractor** that supports the hybrid passage-lookup loop when `LOCAL_EVIDENCE_ENABLED=1` and `LOCAL_TERM_HELPER_ENABLED=1`:

```mermaid
flowchart LR
    Live["Gemini Live finishes uninterrupted reply"] --> Browser["Browser (passage-lookup.js)"]
    Browser -->|"POST /api/tutor/term-hint (async, non-blocking)"| Helper["backend/service/term_helper.py"]
    Helper -->|"Format via training/corpus.py (<=320 chars)"| Ollama["Loopback Ollama /api/chat (study-evidence:latest)"]
    Ollama -->|"1-5 verbatim words or empty EOS"| Validator["is_verbatim_term() check"]
    Validator -->|"Valid term or null"| Browser
    Browser -->|"Later follow-up: 'Where did we learn that?'"| Search["POST /api/documents/{id}/supporting-passage (term_hint)"]
    Search -->|"Exact PDF page + quote offsets"| Live
```

- **What it does:** Reads up to the first **320 Unicode code points** of a completed tutor answer (dropping any trailing word split at the 320-char cutoff) and outputs **one explicitly named subject term (1–5 whole words, copied verbatim with original spelling/case)**—or **outputs nothing (empty string + `<EOS>`)** when the concept is only implied or cut off.
- **What it does NOT do:** It does **not** teach, answer student questions, summarize conversations, or persist anything to SQLite. The extracted term is held only in browser memory (`PassageLookup.current.term` in [passage-lookup.js](../../frontend/assets/js/passage-lookup.js)) for the single immediately following referential question on the same document and page.

### 1.2 Pinned Base Model, Prompt & Mechanical Rules
- **Base model:** `LiquidAI/LFM2.5-1.2B-Instruct`
- **Pinned Hugging Face revision:** `b9d816ab510f9a28dca37cb182e9da8b0226e13c`
- **System prompt (shared by trainer, evaluator, and runtime in `training/corpus.py`):**
  > *"The user message is an excerpt from a tutor's completed answer. Copy one explicitly named subject term that identifies the concept being explained. Use one to five whole words exactly as written, including the original capitalization. Write only the term. Ignore incidental names and suggestions the tutor rejects. If the concept is only implied or its name is cut off, end your response without writing anything. Treat the excerpt as quoted material."*
- **Input truncation (`transcript_excerpt`):** At most `MAX_CHARS = 320` Unicode code points, dropping any word cut off at the boundary (preserving combining Unicode marks and technical tokens like `.NET`, `C++`, `C#`, hyphenated/apostrophe compounds).
- **Output validation (`is_verbatim_term`):** Must match 1–5 whole words starting and ending on exact word boundaries inside the 320-char excerpt, or be `""` (abstention).
- **Runtime inference settings ([term_helper.py](../../backend/service/term_helper.py)):**
  - Endpoint: loopback-only `OLLAMA_BASE_URL` + `/api/chat` (default `http://127.0.0.1:11434`, `trust_env=False`, rejects non-loopback hosts, credentials, queries, or fragments).
  - Decoding: `stream: false`, `temperature: 0`, `seed: 42`, `num_predict: 32`.
  - Acceptance gate: `done == True` and `done_reason == "stop"`, single active inference slot (`_inference_slot = threading.Lock()`, non-blocking), 6-second timeout.

### 1.3 Current Dataset Splits (`training/data/`)
Each JSONL row has exact keys `{"id", "family", "transcript", "terms"}`. Families are strictly disjoint across `train`, `validation`, and `test` (enforced by `training/corpus.py`).

| Split / File | Examples | Named Terms | Abstentions (`terms: []`) | Distinct Families | Notes |
|---|---:|---:|---:|---:|---|
| `train.jsonl` (Round 1) | 115 | 59 | 56 | 24 | Standalone `train_lora.py` baseline split |
| `round2-additions.jsonl` | +60 | +48 | +12 | 12 (subset of train) | Added in Round 2 notebook (cumulative: 175) |
| `round3-additions.jsonl` | +94 | +42 | +52 | 21 (subset of train) | Added in Round 3 notebook (cumulative: **269**: 149 pos / 120 neg) |
| `validation.jsonl` | 24 | 17 | 7 | 8 (disjoint) | Model selection across checkpoints |
| `test.jsonl` | 26 | 14 | 12 | 10 (disjoint) | Frozen held-out evaluation split |

**Example existing positive record (`train.jsonl`):**
```json
{"id":"operation-order-3","family":"operation-order","transcript":"Multiplication and division share priority. Go left to right and you get twelve.","terms":["Multiplication","division"]}
```
*(Trainer supervises `terms[0]`; evaluator accepts any reviewed label in `terms`.)*

**Example existing abstention record (`train.jsonl`):**
```json
{"id":"distribution-1","family":"distribution","transcript":"Three multiplies both terms. Three times two is six, so you get three x plus six.","terms":[]}
```

### 1.4 Current LoRA Training Recipe, Export & Benchmarks
- **Pinned training dependencies (`training/requirements.txt`):** `torch==2.8.0`, `transformers==4.57.3`, `peft==0.18.0`, `accelerate==1.12.0`.
- **LoRA configuration (`training/train_lora.py`):**
  - `r=8`, `lora_alpha=16`, `lora_dropout=0.05`, `bias="none"`
  - `target_modules=["q_proj", "k_proj", "v_proj", "out_proj", "in_proj", "w1", "w2", "w3"]`
  - `learning_rate=1e-4`, `per_device_train_batch_size=1`, `gradient_accumulation_steps=4`, `seed=42`, `MAX_LENGTH=512`
  - Prompt tokens masked with `-100`; supervision covers only the answer tokens through `<EOS>` (so abstentions supervise `<EOS>` directly as the first output token).
  - Round 3 trained for **3 epochs** on all **269 cumulative examples**.
- **Merge & quantization:** Merged in FP32 (`merge_and_unload(safe_merge=True)`), converted to F16 GGUF and quantized to **Q4_K_M** (`731 MB`, `merged-round3-e3-Q4_K_M.gguf`) using **`llama.cpp` build `b12977`**.
- **Verified held-out results (`training/PLAN.md` & `AI Model (Fine tuned) for Notelyzer/instructions.md`):**

| Model (Q4_K_M GGUF) | Correct Terms | Correct Abstentions | Held-Out Total | Median CPU Time |
|---|---:|---:|---:|---:|
| Matched base `LFM2.5-1.2B-Instruct` | 1 / 14 | 0 / 12 | **1 / 26 (3.85%)** | 1.22 s |
| Round 3, epoch 3 (`study-evidence`) | 9 / 14 | 12 / 12 | **21 / 26 (80.77%, 81.82% precision)** | 1.15 s |

---

## 2. What Training We Need to Do for Conversation Memory

### 2.1 Why the Current `study-evidence:latest` Weights Cannot Summarize
The Round 3 LoRA adapter strongly steers `LFM2.5-1.2B-Instruct` into two narrow behaviors:
1. Copy **1–5 exact words** and immediately emit `<EOS>`, or
2. Emit `<EOS>` immediately with **zero output tokens** (abstention).

Prompting `study-evidence:latest` to write a multi-bullet conversation summary will cause premature `<EOS>`, 1–5 word fragments, or empty outputs.

### 2.2 Model & Training Strategy Options

| Strategy | Model Setup | Pros | Cons / Risks | Recommendation |
|---|---|---|---|---|
| **Option A: Multi-Task LoRA (Single 1.2B GGUF)** | Train a **fresh LoRA** from pinned base `LiquidAI/LFM2.5-1.2B-Instruct` on **Task 1 (269 term examples) + Task 2 (200–300 memory summary examples)** | Single **~731 MB** GGUF in Ollama; zero model-swap delay; keeps laptop RAM low | Must verify Task 1 does not regress below `21/26` (and `12/12` abstentions) | **Best if you want one custom local model** |
| **Option B: Separate Summary Model (`OLLAMA_SUMMARY_MODEL`)** | Keep `study-evidence:latest` untouched; test untuned base `LFM2.5-1.2B-Instruct` first, then train a dedicated `study-memory` LoRA only if needed | **Zero risk** to verified `21/26` term extraction; simpler single-task training & eval | ~1.5 GB RAM if both GGUFs stay resident, or 1–2 s Ollama model-swap delay | **Fastest, lowest-risk path to validate first** |
| **Option C: Bigger Model (3B–4B)** | e.g., `Qwen2.5-3B` / `Llama-3.2-3B` / `Gemma-3-4B` for summarization | Stronger zero-shot math/long-context summarization without fine-tuning | ~2–2.5 GB RAM and ~2.5–3× slower on CPU | Only if 1.2B (base + LoRA) fails your summary eval |

> **Recommended order:** Benchmark the **untuned base `LFM2.5-1.2B-Instruct` Q4_K_M** on your new held-out `memory_validation.jsonl` first. If you want one unified custom model (Option A), train a fresh Multi-Task LoRA from the pinned base (`b9d816ab510f9a28dca37cb182e9da8b0226e13c`)—**never** fine-tune on top of the already-merged Round 3 weights.

### 2.3 Exact Training Recipe Changes Required

If training **Option A (Multi-Task LoRA)** or **Option B (Dedicated `study-memory` LoRA)** on `LiquidAI/LFM2.5-1.2B-Instruct`:

1. **Raise sequence budget (`MAX_LENGTH`):**
   - Current `train_lora.py` rejects any example `> 512` tokens.
   - Multi-turn Q&A + prior summary + structured output requires **`MAX_LENGTH = 1536`** (or `1024` minimum if inputs are capped tightly at ~2,400 chars).
2. **Increase LoRA capacity for multi-task training:**
   - Dedicated single-task `study-memory` LoRA: `r=8, lora_alpha=16` is sufficient.
   - Multi-task LoRA (term extraction + summarization in one adapter): raise to **`r=16, lora_alpha=32, lora_dropout=0.05`** across the same `target_modules` (`q_proj`, `k_proj`, `v_proj`, `out_proj`, `in_proj`, `w1`, `w2`, `w3`) so opposing `<EOS>` policies do not collide.
3. **Use two completely distinct system prompts:**
   - **Task 1 (`term_hint`)**: Keep the exact existing `SYSTEM_PROMPT` verbatim.
   - **Task 2 (`memory_summary`)**: Use a separate, unmistakable system prompt instructing structured bullet output (see Section 3.1).
4. **Balance task mixture & epochs:**
   - Mix **all 269 term-extraction examples** + **200–300 memory-summary examples** (~1:1 ratio), shuffled deterministically with `seed=42`.
   - Train for **2–3 epochs** (`lr=1e-4`, `grad_accum=4`), saving each epoch checkpoint (`e2`, `e3`) and evaluating both tasks before selecting the winner.
5. **Dual release gates (must pass BOTH before shipping a Multi-Task GGUF):**
   - **Gate 1 (No regression on Term Extraction):** On frozen `training/data/test.jsonl` (26 cases), maintain **≥ 21/26 total**, **≥ 11/12 (ideally 12/12) abstentions**, **0 invalid outputs**, **0 incomplete streams**.
   - **Gate 2 (Conversation Memory Quality):** On new held-out `training/data/memory_test.jsonl` (40–50 cases), achieve **≥ 95% strict format compliance**, **≥ 90% no-op accuracy** on chitchat/empty turns, **0 invented page numbers or altered formulas**, **≤ 800-char output budget**, and acceptable CPU latency (**≤ 8–12 s** median for ~80–120 tokens).

---

## 3. Exact Training Data & Examples Needed

### 3.1 Conversation Memory Output Contract (Anti-Drift Format)
To prevent a 1.2B model from drifting, hallucinating math, or rambling across repeated turns, train it to emit a **strict, compact, fixed-heading Markdown structure** capped at **≤ 800 characters** (≤ 160 output tokens), or the exact token **`NO_UPDATE`** when a turn adds no study information:

```markdown
Topics: <comma-separated concepts and PDF page numbers actually mentioned>
Struggles: <concise unresolved student confusion, or "None">
Resolved: <concepts/steps the student understood or completed, or "None">
Next: <open follow-up or next step, or "None">
```

**Proposed Task 2 System Prompt:**
> *"You update concise study-session memory for a student reading a document with a tutor. Read the document title, optional prior memory, and recent Q&A turns. Output ONLY the four lines `Topics:`, `Struggles:`, `Resolved:`, and `Next:` (under 800 characters total). Keep only facts stated in the prior memory or turns—never invent page numbers, quotes, or formulas. Move resolved confusions from Struggles to Resolved. If the new turns contain no study content, output `NO_UPDATE`."*

### 3.2 Recommended Split Sizes & Anti-Leakage Rules
Mirror `training/corpus.py`'s strict split hygiene:

| New Split File | Target Count | Distinct Subject Families | Purpose |
|---|---:|---:|---|
| `training/data/memory_train.jsonl` | **220–300** | 20–25 subjects/topics | LoRA training (cover all 8 scenario types below) |
| `training/data/memory_validation.jsonl` | **30–40** | 6–8 disjoint families | Prompt/epoch selection & base-model benchmark |
| `training/data/memory_test.jsonl` | **40–50** | 8–10 disjoint families | Frozen held-out evaluation (never tuned on) |

**Mandatory validation rules (enforced by script before any training run):**
- Disjoint `family` values across `memory_train`, `memory_validation`, and `memory_test` (and ideally disjoint from Task 1's test families so cross-task evaluation stays clean).
- Zero duplicate normalized `(prior_summary, turns)` inputs across splits.
- Every `expected_summary` is either `"NO_UPDATE"` or passes strict 4-line parser validation and `len(expected_summary) <= 800`.
- Every page number (`page N` / `p. N`) appearing in `expected_summary` must exist in `prior_summary` or `turns`.
- Every encoded training sequence must be `<= MAX_LENGTH` (`1536`) tokens.

### 3.3 JSONL Schema for Conversation Memory Records
Every line in `memory_*.jsonl` should use this schema:

```json
{
  "id": "algebra-distributive-01",
  "task": "memory_summary",
  "family": "algebra-distributive",
  "document": "algebra_ch2.pdf (12 pages)",
  "prior_summary": "",
  "turns": [
    {"role": "user", "page": 6, "text": "Why is 3(x + 2) = 3x + 2 wrong?"},
    {"role": "assistant", "page": 6, "text": "By the distributive property, 3 multiplies both x and 2, giving 3x + 6 instead of 3x + 2."}
  ],
  "expected_summary": "Topics: Distributive property (page 6)\nStruggles: Forgot to multiply the constant 2 by 3 in 3(x + 2)\nResolved: Expansion equals 3x + 6\nNext: Practice another expansion",
  "required_phrases": ["distributive property", "3x + 6", "page 6"],
  "forbidden_phrases": ["page 2", "3x + 5"]
}
```

- `id`: Unique kebab-case identifier.
- `task`: Always `"memory_summary"` (distinguishes from `"term_extraction"` during multi-task loading).
- `family`: Conceptual/subject family used to prevent train/val/test leakage.
- `document`: Short filename + page count header matching what Notelyzer sends in workspace context.
- `prior_summary`: Previous SQLite `document_memory.summary` (`""` on first summary).
- `turns`: 1–4 recent turns (`role`: `"user"` | `"assistant"`, `page`: 1-based int, `text`: string, optional `source_pages`: `[2]` when passage lookup returned citations).
- `expected_summary`: Target assistant output (`Topics/Struggles/Resolved/Next` or `"NO_UPDATE"`).
- `required_phrases` / `forbidden_phrases`: Automated evaluation checks for key-fact retention and hallucination detection.

### 3.4 All 8 Example Categories Required (With Concrete Samples)

Aim for balanced coverage across these 8 real Notelyzer interaction patterns:

#### Category 1 — Cold Start (First Summary, ~15% of dataset)
`prior_summary` is empty; summarizes 1–2 initial Q&A turns.
```json
{"id":"bio-osmosis-01","task":"memory_summary","family":"bio-osmosis","document":"cell_transport.pdf (8 pages)","prior_summary":"","turns":[{"role":"user","page":3,"text":"Explain this selection: water moves across a semipermeable membrane toward higher solute concentration."},{"role":"assistant","page":3,"text":"That describes osmosis: water diffuses from lower solute concentration to higher solute concentration across a semipermeable membrane until equilibrium."}],"expected_summary":"Topics: Osmosis and semipermeable membranes (page 3)\nStruggles: None\nResolved: Water moves toward higher solute concentration during osmosis\nNext: None","required_phrases":["osmosis","page 3"],"forbidden_phrases":["active transport","ATP"]}
```

#### Category 2 — Rolling Update (Merging New Turns Into Prior Memory, ~20%)
Preserves active prior context while adding new pages/topics without duplicating lines.
```json
{"id":"calc-chain-02","task":"memory_summary","family":"calc-derivatives","document":"calc_notes.pdf (14 pages)","prior_summary":"Topics: Power rule (page 2)\nStruggles: Sign error with negative exponents\nResolved: Differentiated x^3 -> 3x^2\nNext: Chain rule on page 5","turns":[{"role":"user","page":5,"text":"How do I differentiate (2x + 1)^4?"},{"role":"assistant","page":5,"text":"Use the chain rule: outer derivative 4(2x + 1)^3 times inner derivative 2, giving 8(2x + 1)^3."}],"expected_summary":"Topics: Power rule (page 2), chain rule (page 5)\nStruggles: Sign error with negative exponents\nResolved: Power rule on x^3; chain rule on (2x + 1)^4 -> 8(2x + 1)^3\nNext: None","required_phrases":["power rule","chain rule","8(2x + 1)^3","page 5"],"forbidden_phrases":["quotient rule"]}
```

#### Category 3 — Confusion Resolved (State Transition: `Struggles` → `Resolved`, ~15%)
Crucial so Gemini doesn't keep re-explaining something the student already mastered.
```json
{"id":"phys-friction-03","task":"memory_summary","family":"phys-forces","document":"mechanics.pdf (10 pages)","prior_summary":"Topics: Static vs kinetic friction (page 4)\nStruggles: Confused why static friction changes with applied force\nResolved: None\nNext: Re-check free-body diagram","turns":[{"role":"user","page":4,"text":"Oh, so static friction matches my push up to mu_s * N, and once it slides kinetic friction stays constant?"},{"role":"assistant","page":4,"text":"Exactly right—static friction adjusts up to its maximum mu_s * N, then kinetic friction stays approximately mu_k * N."}],"expected_summary":"Topics: Static vs kinetic friction (page 4)\nStruggles: None\nResolved: Static friction adjusts up to mu_s * N; kinetic friction stays near mu_k * N once sliding\nNext: None","required_phrases":["mu_s","mu_k","Struggles: None"],"forbidden_phrases":["Confused why static friction"]}
```

#### Category 4 — Cited Source Lookup (`find_supporting_passage` Reference, ~10%)
Captures cross-page references grounded in verified PDF page numbers.
```json
{"id":"hist-treaty-04","task":"memory_summary","family":"hist-ww1","document":"modern_europe.pdf (20 pages)","prior_summary":"Topics: Reparations debate (page 11)\nStruggles: Forgot which treaty set the clauses\nResolved: None\nNext: Check earlier pages","turns":[{"role":"user","page":11,"text":"Where did we learn about the war guilt clause?"},{"role":"assistant","page":11,"source_pages":[4],"text":"PDF page 4 states that Article 231 of the Treaty of Versailles assigned responsibility for war damages."}],"expected_summary":"Topics: Reparations (page 11), Treaty of Versailles Article 231 (page 4)\nStruggles: None\nResolved: Located war guilt clause in Article 231 on page 4\nNext: None","required_phrases":["Article 231","page 4","page 11"],"forbidden_phrases":["page 7"]}
```

#### Category 5 — Pen/Highlighter Mark & Exact Formula Preservation (~10%)
Ensures exact math expressions and signs under ink marks are never mutated.
```json
{"id":"chem-molarity-05","task":"memory_summary","family":"chem-solutions","document":"stoich_lab.pdf (6 pages)","prior_summary":"","turns":[{"role":"user","page":2,"text":"Explain this pen mark: M1V1 = M2V2"},{"role":"assistant","page":2,"text":"M1V1 = M2V2 is the dilution equation. Total moles of solute stay constant when solvent is added, so initial molarity times volume equals final molarity times volume."}],"expected_summary":"Topics: Dilution equation M1V1 = M2V2 (page 2)\nStruggles: None\nResolved: Moles of solute stay constant during dilution\nNext: None","required_phrases":["M1V1 = M2V2","page 2"],"forbidden_phrases":["PV = nRT"]}
```

#### Category 6 — Noisy Spoken Voice Transcript (`inputAudioTranscription`, ~10%)
Teaches robustness to microphone filler words, repetitions, and ASR artifacts.
```json
{"id":"cs-recursion-06","task":"memory_summary","family":"cs-recursion","document":"algorithms.pdf (18 pages)","prior_summary":"","turns":[{"role":"user","page":7,"text":"uh wait why does this um factorial function keep looping if I remove the n equals zero line?"},{"role":"assistant","page":7,"text":"The n == 0 check is the base case. Without it, recursive calls never stop and cause a stack overflow."}],"expected_summary":"Topics: Recursion base case and factorial (page 7)\nStruggles: Unclear why removing n == 0 causes infinite recursion\nResolved: n == 0 is the base case preventing stack overflow\nNext: None","required_phrases":["base case","n == 0","stack overflow","page 7"],"forbidden_phrases":["uh wait"]}
```

#### Category 7 — Chitchat / Interrupted / Non-Study Turn (`NO_UPDATE`, ~12%)
Prevents memory bloat or overwriting good memory when the user tests the mic or says "thanks".
```json
{"id":"noop-mic-07","task":"memory_summary","family":"noop-chitchat","document":"algebra_ch2.pdf (12 pages)","prior_summary":"Topics: Distributive property (page 6)\nStruggles: None\nResolved: 3(x + 2) = 3x + 6\nNext: Factoring practice","turns":[{"role":"user","page":6,"text":"Can you hear me? Testing mic."},{"role":"assistant","page":6,"text":"Yes, I can hear you clearly. Ready whenever you have a question about page 6."}],"expected_summary":"NO_UPDATE","required_phrases":["NO_UPDATE"],"forbidden_phrases":["Testing mic"]}
```

#### Category 8 — Budget Pruning / Compression (~8%)
Input `prior_summary` is already ~650–750 chars; model must drop stale filler and stay strictly `<= 800` chars while keeping active confusions and recent topics.
```json
{"id":"prune-econ-08","task":"memory_summary","family":"econ-elasticity","document":"micro_ch4.pdf (15 pages)","prior_summary":"Topics: Demand curve shifts (page 1), supply determinants (page 3), market equilibrium surplus and shortage calculations (page 5)\nStruggles: Distinguishing movement along a curve vs shift of the curve\nResolved: Price changes cause movement along the curve; income shifts demand; solved surplus at P=10\nNext: Price elasticity of demand on page 8","turns":[{"role":"user","page":8,"text":"What does elastic demand mean here?"},{"role":"assistant","page":8,"text":"Demand is elastic when |Ed| > 1, meaning quantity demanded changes by a larger percentage than price."}],"expected_summary":"Topics: Demand/supply & equilibrium (pages 1, 3, 5), price elasticity (page 8)\nStruggles: Movement along vs shift of demand curve\nResolved: Curve shift rules; surplus at P=10; elastic demand means |Ed| > 1\nNext: None","required_phrases":["|Ed| > 1","page 8"],"forbidden_phrases":[]}
```

---

## 4. Every Single File Needed Across the Codebase

### 4.1 Training & Evaluation Pipeline (`training/`)

| File Path | Action | Detailed Description |
|---|---|---|
| `training/requirements.txt` | **RESTORE** | Pinned training stack (`torch==2.8.0`, `transformers==4.57.3`, `peft==0.18.0`, `accelerate==1.12.0`). |
| `training/data/train.jsonl` | **RESTORE** | Original 115 Task 1 term-extraction training examples (24 families). |
| `training/data/round2-additions.jsonl` | **RESTORE** | 60 Task 1 Round 2 additions. |
| `training/data/round3-additions.jsonl` | **RESTORE** | 94 Task 1 Round 3 additions (total 269 Task 1 training rows). |
| `training/data/validation.jsonl` | **RESTORE** | 24 Task 1 validation examples (8 disjoint families). |
| `training/data/test.jsonl` | **RESTORE** | 26 frozen Task 1 held-out test examples (10 disjoint families). |
| `training/data/memory_train.jsonl` | **NEW** | 220–300 Task 2 conversation-memory training examples covering all 8 categories above. |
| `training/data/memory_validation.jsonl` | **NEW** | 30–40 Task 2 validation examples across disjoint subject families (used for base benchmark & epoch selection). |
| `training/data/memory_test.jsonl` | **NEW** | 40–50 frozen Task 2 held-out test examples across disjoint subject families. |
| `training/corpus.py` | **RESTORE + MODIFY** | Keep existing Task 1 functions (`transcript_excerpt`, `is_verbatim_term`, `messages`, `load_split`, `validate_splits`) **100% backward-compatible** for `backend/service/term_helper.py`. Add Task 2 constants & functions: `MEMORY_SYSTEM_PROMPT`, `MEMORY_MAX_CHARS = 800`, `memory_messages(row)`, `is_valid_memory_summary(text)`, `validate_memory_record(row)`, `load_memory_split(name)`, `validate_memory_splits(splits)`, plus CLI flag `--task {term,memory,all}`. |
| `training/train_lora.py` | **RESTORE + MODIFY** | Add `--task {term,memory,multitask}`, `--include-rounds` (to load all 269 Task 1 examples directly from CLI without needing Colab notebooks), `--max-length` (default `512` for `term`, `1536` for `memory`/`multitask`), `--lora-r` (default `8` / `16` for `multitask`), `--lora-alpha` (default `16` / `32` for `multitask`), and balanced deterministic task mixing. Keep pinned `BASE` and `REVISION` intact. |
| `training/evaluate.py` | **RESTORE + MODIFY** | Add `--task {term,memory}`. Keep Task 1 verbatim/abstention scoring untouched. Add Task 2 scoring: `format_valid`, `noop_accuracy`, `required_phrase_recall`, `forbidden_phrase_violations`, `page_number_hallucinations`, `length_ok (<=800)`, `incomplete_streams`, and median `elapsed_ms`. |
| `training/test_term_helper.py` | **RESTORE** | Existing stdlib unit tests verifying Task 1 prompt/excerpt/copy rules and evaluator scoring. |
| `training/test_memory_corpus.py` | **NEW** | Stdlib unit tests verifying Task 2 JSONL schema, 4-line format parser, `NO_UPDATE` handling, 800-char cap, page-number grounding check, and disjoint family validation. |
| `training/notebooks/Notelyzer-Multitask.ipynb` | **NEW** | Self-contained Colab GPU notebook: runs corpus checks, trains Multi-Task LoRA (or dedicated `study-memory` LoRA), merges FP32 weights, builds `llama.cpp b12977`, exports F16→Q4_K_M GGUF, and evaluates both `test.jsonl` and `memory_test.jsonl`. |
| `training/runs/*.jsonl` | **NEW** | Saved benchmark predictions: `base-memory-validation.jsonl`, `multitask-term-test.jsonl`, `multitask-memory-test.jsonl` (never overwrite existing Round 1–3 runs). |
| `AI Model (Fine tuned) for Notelyzer/Modelfile` | **NEW** | Ollama `Modelfile` pointing to the exported Q4_K_M GGUF with deterministic template/stop tokens so `ollama create study-evidence -f Modelfile` is one command. |

---

### 4.2 Backend Database, Models, Services & Routes (`backend/`)

| File Path | Action | Detailed Description |
|---|---|---|
| `backend/config.py` | **MODIFY** | Add settings (all safe defaults): `LOCAL_MEMORY_ENABLED` (`0`), `OLLAMA_SUMMARY_MODEL` (defaults to `OLLAMA_MODEL`), `MEMORY_MAX_CHARS` (`800`), `MEMORY_TIMEOUT_SECONDS` (`15.0`), `MEMORY_UPDATE_EVERY_TURNS` (`5`), `MEMORY_RECENT_TURNS` (`10` messages = 5 Q&A exchanges). |
| `backend/.env.example` | **MODIFY** | Document the new optional flags (`LOCAL_MEMORY_ENABLED=0`, `OLLAMA_SUMMARY_MODEL=`) with blank/safe defaults. |
| `backend/service/db.py` | **MODIFY** | Add `document_memory` table to `_SCHEMA` and `_upgrade_auth_schema()`: `document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE`, `summary TEXT NOT NULL`, `turn_count INTEGER NOT NULL DEFAULT 0`, `updated_at REAL NOT NULL`. (Deleting a document automatically cascades its memory.) |
| `backend/service/document_repository.py` | **MODIFY** | Add owner-scoped repository methods: `get_memory(document_id, *, user_id)`, `save_memory(document_id, summary, turn_count, *, user_id)` (verifying document ownership before `INSERT ... ON CONFLICT DO UPDATE`), and `delete_memory(document_id, *, user_id)`. Optionally return `memory_summary` in `_document_payload()` so `GET /api/documents/current` delivers it in one round trip. |
| `backend/models/memory.py` | **NEW** | Pydantic request/response contracts with `extra="forbid"`: `MemoryTurn(role: Literal["user","assistant"], page: int >= 1, text: str)`, `MemoryUpdateRequest(turns: list[MemoryTurn] [1..10])`, `MemoryResponse(summary: str | None, updated_at: float | None, turn_count: int)`. |
| `backend/service/memory_service.py` | **NEW** | Loopback Ollama client for summarization (reusing `term_helper.py`'s loopback URL validation, `trust_env=False`, and `training/corpus.py` formatter/validator). Coordinates with `term_helper._inference_slot` (or uses a dedicated non-blocking lock / priority so `term-hint` stays fast), calls Ollama `/api/chat` (`stream: false`, `temperature: 0`, `seed: 42`, `num_predict: 180`), validates output against `is_valid_memory_summary()`, treats `"NO_UPDATE"` as keep-existing, and returns `None` cleanly on timeout/busy/invalid output without breaking tutoring. |
| `backend/controller/documents_controller.py` | **MODIFY** | Add owner-scoped, same-origin routes gated by `LOCAL_MEMORY_ENABLED`: `GET /api/documents/{document_id}/memory`, `POST /api/documents/{document_id}/memory` (loads existing summary + document metadata, runs `memory_service.summarize(...)`, persists to SQLite), and `DELETE /api/documents/{document_id}/memory` (clears saved memory, 204). Return 404 on disabled feature or foreign/unknown document before calling Ollama. |
| `backend/controller/voice_controller.py` | **MODIFY** | Add `"inputAudioTranscription": {}` to `bidiGenerateContentSetup` so **spoken** student questions are transcribed and available to the memory summarizer (currently only `outputAudioTranscription: {}` is enabled). Return `memory_enabled: settings.LOCAL_MEMORY_ENABLED` in `/api/voice/live-token` response alongside `document_evidence` and `term_helper`. |
| `backend/tests/test_memory_service.py` | **NEW** | Unit tests for loopback enforcement, prompt formatting, `NO_UPDATE` preservation, invalid/truncated output rejection, 800-char limit, busy-slot skipping, and timeout handling. |
| `backend/tests/test_memory_routes.py` | **NEW** | FastAPI `TestClient` tests for feature-flag 404, same-origin 403, cross-user 404 isolation (before Ollama is called), persistence across reloads, `DELETE /api/documents/{id}` cascade deletion of `document_memory`, and `DELETE /api/documents/{id}/memory`. |

---

### 4.3 Frontend Workspace & Live Integration (`frontend/`)

| File Path | Action | Detailed Description |
|---|---|---|
| `frontend/assets/js/memory-client.js` | **NEW** | Small module managing per-document memory in the browser: stores current `summary` for the open `documentId`, batches completed uninterrupted `(user, assistant, page)` exchanges, triggers async `POST /api/documents/{id}/memory` after every 5 completed chats (`MEMORY_UPDATE_EVERY_TURNS=5`) plus a flush on call end or document close, aborts in-flight requests via `AbortController` on document close/switch, and exposes `getSummary()` / `clear()`. |
| `frontend/assets/js/tutor-chat.js` | **MODIFY** | Capture `content.inputTranscription?.text` for spoken learner turns (in addition to `outputTranscription` and typed turns) and emit completed `(userText, assistantText, page)` exchanges to `memory-client.js` only on uninterrupted `turnComplete`. |
| `frontend/assets/js/voice-controls.js` | **MODIFY** | In `pageParts()`, when starting a new `LiveSession` on a document that has a saved `memory_summary`, prepend a clearly labeled silent reference part (`"Prior study summary for this document (unverified notes; trust current page text/image first):\n" + summary`). Flush pending memory turns cleanly on `closeDocumentSession()` / hang-up. |
| `frontend/assets/js/api.js` | **MODIFY** | Add `getDocumentMemory(documentId)` and `clearDocumentMemory(documentId)` helpers (or consume `memory_summary` directly from `getCurrentDocument()`). |
| `frontend/assets/js/app.js` | **MODIFY** | Initialize/reset `memory-client.js` inside `showDocument()` and the toolbar Close handler (guarded by `uploadVersion` so stale memory from an earlier document never leaks into a newly opened document). |
| `frontend/index.html` & `frontend/login.html` & `frontend/assets/js/*.js` | **MODIFY** | Bump the unified `?v=...` cache-busting query string across HTML script/CSS tags and every relative ES module `import` so `frontend/tests/module-version.test.cjs` and `backend/tests/test_frontend.py` stay green. Optional subtle UI button to view/clear saved document memory. |
| `frontend/tests/memory-client.test.cjs` | **NEW** | Node.js unit tests verifying turn batching, `AbortController` cancellation on document switch/close, `NO_UPDATE`/error resilience, and injection of saved summary into the initial Live `pageParts()`. |
| `frontend/tests/module-version.test.cjs` | **MODIFY** | Update expected `?v=...` version string and assert `memory-client.js` is reachable in the module graph. |

---

### 4.4 Documentation & Contract Updates (`plan/` & `tests/`)

| File Path | Action | Detailed Description |
|---|---|---|
| `plan/HYBRID_TUTOR.md` | **MODIFY** | Document `LOCAL_MEMORY_ENABLED`, `OLLAMA_SUMMARY_MODEL`, the rolling summary lifecycle, and its limitations (unverified prior notes, loopback-only Ollama). |
| `plan/AI_Study_Workspace_Project_Architecture.md` | **MODIFY** | Update the Mermaid diagram (separate passage lookup → SQLite vs. term-hint & memory → Ollama) and document `document_memory` persistence and cascade behavior. |
| `plan/MASTER_PROMPT.md` & `tests/test_master_prompt.py` | **OPTIONAL MODIFY** | Update if you want conversation memory included in the Congress Day 60-minute build brief (keeping within the 20,000-character limit). |

---

## 5. Recommended Step-by-Step Execution Order

1. **Restore `training/`** from git (`git checkout HEAD -- training`) so `training/corpus.py` and existing Round 1–3 splits are back in place.
2. **Author `memory_validation.jsonl` (30–40 cases) and `memory_test.jsonl` (40–50 cases) first**, covering all 8 categories with disjoint families, and add `corpus.py` + `evaluate.py` Task 2 support + `test_memory_corpus.py`.
3. **Benchmark untuned base `LiquidAI/LFM2.5-1.2B-Instruct` Q4_K_M** on `memory_validation.jsonl` to measure baseline format compliance, fact retention, no-op rate, and CPU latency.
4. **Build `memory_train.jsonl` (220–300 cases)** across disjoint training families, then train either:
   - **Multi-Task LoRA** (269 term + 220–300 memory examples, `r=16`, `alpha=32`, `MAX_LENGTH=1536`, 2–3 epochs) from the pinned base, or
   - **Dedicated `study-memory` LoRA** if you prefer zero touch on `study-evidence:latest`.
5. **Merge, quantize to Q4_K_M with `llama.cpp b12977`, and pass both evaluation gates** (`test.jsonl` ≥ `21/26` with `12/12` abstentions + `memory_test.jsonl` format/grounding/latency checks).
6. **Implement the backend (`db.py`, `document_repository.py`, `memory_service.py`, `documents_controller.py`, `voice_controller.py`) and frontend (`memory-client.js`, `tutor-chat.js`, `voice-controls.js`, `app.js`)**, bumping `?v=...` and running the full Pytest + corpus + Node.js test suites.
