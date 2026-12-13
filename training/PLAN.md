# Fine-tuning the local term helper

The laptop helper has one job. After Gemini finishes an uninterrupted answer, it may copy one explicitly named subject term for a later question such as “Where did we learn that?” Gemini gives the full explanation, and the browser streams that transcript directly into chat. Ordinary laptop code searches the open PDF and verifies up to two passages when a source is requested. Gemini decides whether they support the answer. Neither the original question nor a later lookup waits for the helper. [Hybrid tutor](../plan/HYBRID_TUTOR.md) · [Local evidence plan](../plan/GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md)

## Corpus and model input

The corpus retains all 132 original simulated English replies in their original exercise families and splits, with 33 additional teaching examples. The training split includes a four-word term, `addition property of equality`. Validation covers both four-word and five-word terms using different concepts.

| Split | Examples | Families | Named term | No term |
|---|---:|---:|---:|---:|
| [Training](data/train.jsonl) | 115 | 24 | 59 | 56 |
| [Validation](data/validation.jsonl) | 24 | 8 | 17 | 7 |
| [Test](data/test.jsonl) | 26 | 10 | 14 | 12 |

Each UTF-8 JSONL row contains `id`, `family`, `transcript` and `terms`. Only the first **320 Unicode code points** of the transcript may enter the user message. If the limit cuts through a word, including between a letter and its combining accent, drop the entire partial word. Copy accepted terms using the exact source spelling. Training and evaluation use the same prompt and excerpt function. Use the same rule for a future demo integration. The validator detects duplicate visible excerpts and checks that a family occurs in just one split. [Corpus and formatter](corpus.py)

```json
{"id":"states-of-water-3","family":"states-of-water","transcript":"The ice remains water while it changes from solid to liquid. That change is melting.","terms":["melting"]}
```

The supervised reply here is exactly `melting`. Each reviewed term must be a contiguous, case-sensitive match of one to five whole words in the visible excerpt. List the primary term first. If another explicitly named term equally identifies what the tutor explains, list it as an acceptable alternative for scoring. The trainer teaches one answer per example. The order-of-operations replies mentioning `sum` or `product` as intermediate results use an empty label because neither reply names the rule.

For the reply “Three multiplies both terms. Three times two is six, so you get three x plus six,” the list is `[]`. The explanation demonstrates the distributive property without naming it. An empty list trains an empty assistant response with only the end-of-answer token supervised. A cleanly finished empty response means **no hint**. Interruption, document replacement and a stale turn are handled by the application. It skips or discards that job before a hint can be used. [Trainer](train_lora.py) · [Turn lifecycle](../plan/GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md#keeping-the-result-attached-to-the-right-question)

## Check the data and benchmark the released model

From the project root, run the corpus checks and regression tests. Both commands use the Python standard library.

```powershell
python -B training/corpus.py
python -B -m unittest discover -s training -p "test_*.py"
```

For the baseline, serve the published LiquidAI LFM2.5-1.2B-Instruct QAD-Q4_0 GGUF on the laptop. Set the model path to the downloaded file and run these commands in separate terminals. Warm the server once with an unrelated synthetic excerpt before timing validation. [Released weights](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/blob/main/LFM2.5-1.2B-Instruct-QAD-Q4_0.gguf)

```powershell
llama-server.exe -m "C:\models\LFM2.5-1.2B-Instruct-QAD-Q4_0.gguf" --alias study-evidence --host 127.0.0.1 --port 8080 -ngl 0 -t 4 -c 2048 -np 1 --jinja
```

```powershell
python training/evaluate.py --split validation --output training/runs/repeat-validation.jsonl
```

Use the untouched model first. Count correct named terms over examples with a term and correct abstentions over examples with an empty list. The evaluator also counts missed terms, wrong copied terms, verbatim false hints on no-term cases, invalid outputs and incomplete completions. It preserves the raw reply, checks the exact copied wording and requires a clean stop. Extra explanation, invented wording or the wrong case fails the copy check. A truncated reply earns no credit. Report the median total local request time, including abstentions. This measures the background helper. Gemini’s time to first visible text is measured separately in matched Live sessions. [Evaluator](evaluate.py)

**Base result on the revised validation split.** On the i5-1235U laptop with four CPU threads, the released QAD model returned **0/17 correct named terms and 0/7 correct abstentions**. All 24 responses failed the exact-copy check. For the new five-word target `law of conservation of energy`, it returned `THERMODYNAMICS`. The median warmed-up local request took **1.916 seconds**. Use these 24 cases when comparing subsequent validation runs. The test split is reserved for the frozen base and adapter comparison. [Revised validation predictions](runs/base-validation-24.jsonl)

On the original 22 validation cases, the released model scored 0/15 on named terms and 0/7 on abstentions, with a median warmed-up local request of 1.92 seconds. A separate prompt trial with a worked example repeated the example term on all 22 rows, so the kit keeps the original extraction prompt. [Original validation predictions](runs/base-validation.jsonl)

The baseline used llama.cpp build `b12977`, seed 42, greedy decoding, a 32-token cap, and LiquidAI GGUF revision `8ed288026e23958ad9dfa92d53ed773a8eee7125`. The weights’ SHA-256 was `bb741ebb106d543e9de114b843a3d3d73d51c74b5801e69da2abde821a0cb3e1`. [llama.cpp build](https://github.com/ggml-org/llama.cpp/releases/tag/b12977) · [Model revision](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/tree/8ed288026e23958ad9dfa92d53ed773a8eee7125)

## Fit and compare an adapter

Use the validation errors to decide whether to fit a LoRA adapter. Train only on the training split. Choose settings on validation and score the frozen base/adapter pair once on test. The pinned base is `LiquidAI/LFM2.5-1.2B-Instruct` at revision `b9d816ab510f9a28dca37cb182e9da8b0226e13c`. The trainer masks the prompt and supervises only the copied term and its end marker, or just the end marker for an abstention. It checks that those tokens decode to the intended answer and rejects examples over its 512-token training window. The pinned tokenizer reproduced all 165 labels, including 75 abstentions that supervised exactly one end token. The longest full example used 175 tokens, and the longest supervised answer used 8 tokens including its end marker. [Pinned model](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/tree/b9d816ab510f9a28dca37cb182e9da8b0226e13c) · [Trainer](train_lora.py)

On a Linux CUDA training host, use a compatible PyTorch wheel and the pinned packages. Run from the project root. Each training or merge invocation needs a fresh output directory. The one-step run checks the environment before a full run. [Requirements](requirements.txt)

```bash
python3.11 -m venv .venv-study
source .venv-study/bin/activate
python -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cu128
python -m pip install -r training/requirements.txt
python -m pip check
python training/corpus.py
python training/train_lora.py train --max-steps 1 --output-dir runs/smoke
python training/train_lora.py train --epochs 2 --output-dir runs/terms
python training/train_lora.py merge --adapter runs/terms/adapter --output-dir runs/merged
```

The starting recipe uses LoRA rank 8, alpha 16, learning rate 0.0001 and four gradient-accumulation steps. Keep the adapter and run settings. Export the original pinned base and the merged weights with the **same llama.cpp build and quantization** to isolate the effect of tuning. The released QAD model is a separate deployment baseline. [llama.cpp conversion and quantization](https://github.com/ggml-org/llama.cpp/tree/master/tools/quantize)

```bash
hf download LiquidAI/LFM2.5-1.2B-Instruct --revision b9d816ab510f9a28dca37cb182e9da8b0226e13c --local-dir runs/base
git clone https://github.com/ggml-org/llama.cpp.git runs/llama.cpp
git -C runs/llama.cpp rev-parse HEAD > runs/llama-revision.txt
cmake -S runs/llama.cpp -B runs/llama-build -DCMAKE_BUILD_TYPE=Release
cmake --build runs/llama-build --config Release --target llama-quantize -j 4
python3.11 -m venv runs/converter-env
runs/converter-env/bin/python -m pip install -r runs/llama.cpp/requirements/requirements-convert_hf_to_gguf.txt
for variant in base merged; do
  runs/converter-env/bin/python runs/llama.cpp/convert_hf_to_gguf.py "runs/$variant" --outfile "runs/$variant-f16.gguf" --outtype f16
  runs/llama-build/bin/llama-quantize "runs/$variant-f16.gguf" "runs/$variant-Q4_K_M.gguf" Q4_K_M
done
sha256sum runs/*-Q4_K_M.gguf
```

Serve the two matching exports one at a time. Use the same prompt, server build, CPU thread count, seed, greedy decoding and 32-token output cap. Write each run to a distinct predictions file. Compare term recall, abstentions and false hints on the same cases, then test whether accepted terms help a follow-up about an earlier page. The saving from sending a selection or crop once belongs to the browser’s first-question dispatch. The default sends neighboring pages and the full-quality image. [Hybrid cost assumptions](../plan/HYBRID_TUTOR.md#what-sending-the-target-once-saves)
