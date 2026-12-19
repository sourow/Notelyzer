# Fine-tuning the local term helper

After Gemini finishes an uninterrupted answer, the [optional helper](../backend/service/term_helper.py) can copy a named concept to help locate a passage for a follow-up like “Where did we learn that?” Gemini explains the lesson. The helper runs in the background and the [passage search](../backend/service/passage_service.py) can proceed without a hint. See the [hybrid tutor](../plan/HYBRID_TUTOR.md) for the complete interaction.

## Held-out results

The final model handled **21 of 26 cases correctly (80.77%)** on simulated English tutor replies. The score measures exact term extraction and abstention. Gemini’s teaching quality and the accuracy of page citations require separate evaluations.

| Saved predictions | Correct terms | Correct abstentions | Total correct | Median request time |
|---|---:|---:|---:|---:|
| [Matched base](runs/matched-base-test.jsonl) | 1/14 | 0/12 | 1/26 | 1.22 s |
| [Round 3, epoch 3](runs/round3-e3-test.jsonl) | 9/14 | 12/12 | 21/26 | 1.15 s |

Both models used Q4_K_M quantization. The tuned model missed three named terms and copied the wrong term twice. Request times include abstentions and apply to the recorded local runs.

The [evaluator](evaluate.py) counts a term only when it exactly matches an accepted label and the model stops cleanly. An empty response earns credit only on an example without a named term. These are the saved scores on the [24 validation examples](data/validation.jsonl) used to compare checkpoints.

| Saved predictions | Correct terms | Correct abstentions | Total correct |
|---|---:|---:|---:|
| [Released QAD-Q4_0](runs/base-validation-24.jsonl) | 0/17 | 0/7 | 0/24 |
| [Matched Q4_K_M base](runs/matched-base-validation.jsonl) | 0/17 | 0/7 | 0/24 |
| [Round 1](runs/tuned-validation.jsonl) | 7/17 | 7/7 | 14/24 |
| [Round 2](runs/round2-validation.jsonl) | 15/17 | 3/7 | 18/24 |
| [Round 3, epoch 2](runs/round3-e2-validation.jsonl) | 10/17 | 7/7 | 17/24 |
| [Round 3, epoch 3](runs/round3-e3-validation.jsonl) | 12/17 | 6/7 | 18/24 |

The [earlier QAD run](runs/base-validation.jsonl) used only 22 validation cases. The released [QAD weights](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-GGUF/tree/8ed288026e23958ad9dfa92d53ed773a8eee7125) had SHA-256 `bb741ebb106d543e9de114b843a3d3d73d51c74b5801e69da2abde821a0cb3e1`. Use the matched Q4_K_M export as the baseline when measuring the effect of tuning.

## Corpus and model input

Each notebook embeds a self-contained training kit. The kit combines the original examples with all additions up to that round. Each training run starts from the same pinned base.

| Notebook | Examples added | Cumulative training examples | Epochs |
|---|---:|---:|---:|
| [Round 1](notebooks/Notelyzer-Colab.ipynb) | [115 original](data/train.jsonl) | 115 | 2 |
| [Round 2](notebooks/Notelyzer-Round2.ipynb) | [60 more](data/round2-additions.jsonl) | 175 | 2 |
| [Round 3](notebooks/Notelyzer-Round3.ipynb) | [94 more](data/round3-additions.jsonl) | 269 | 3 |

The standalone scripts load `data/train.jsonl` with **115 examples**. Use the Round 3 notebook to reproduce the 269-example training run. All three kits use the same [validation](data/validation.jsonl) and [test](data/test.jsonl) splits. Training, validation and test cover 24, 8 and 10 distinct exercise families respectively. The [corpus validator](corpus.py) checks for overlapping families, repeated IDs and duplicate visible excerpts across splits.

Each UTF-8 JSONL record contains `id`, `family`, `transcript` and `terms`. The training code, evaluator and app share the same prompt and formatting rules. They take up to 320 Unicode code points from the transcript and drop any word cut off at the end.

```json
{"id":"states-of-water-3","family":"states-of-water","transcript":"The ice remains water while it changes from solid to liquid. That change is melting.","terms":["melting"]}
```

The model should copy one to five complete words with the original spelling and case. The trainer teaches the first accepted label, here `melting`. Scoring accepts any reviewed label. When the reply demonstrates a rule without naming it, `terms` is empty and the model learns to stop immediately.

## Reproduce a run

Run the standalone split checks and unit tests from the repository root with the Python standard library.

```sh
python -B training/corpus.py
python -B -m unittest discover -s training -p "test_*.py"
```

The [trainer](train_lora.py) pins [LiquidAI/LFM2.5-1.2B-Instruct](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/tree/b9d816ab510f9a28dca37cb182e9da8b0226e13c). LoRA uses rank 8, alpha 16, dropout 0.05, learning rate 0.0001, four gradient accumulation steps and seed 42. The trainer masks the prompt, supervises the answer through its end marker and rejects sequences longer than 512 tokens.

For the original split on Linux with a compatible CUDA GPU, install the [pinned packages](requirements.txt). Use a fresh output directory for each run.

```bash
python3.11 -m venv .venv-study
source .venv-study/bin/activate
python -m pip install torch==2.8.0 --index-url https://download.pytorch.org/whl/cu128
python -m pip install -r training/requirements.txt
python -m pip check
python training/train_lora.py train --max-steps 1 --output-dir training/runs/smoke
python training/train_lora.py train --epochs 2 --output-dir training/runs/terms
python training/train_lora.py merge --adapter training/runs/terms/adapter --output-dir training/runs/merged
```

The standalone trainer saves the adapter with the lowest validation loss. The Round 3 notebook also exports the epoch 2 and 3 checkpoints individually. The Round 1 notebook shows how to export the base model. The notebooks use [llama.cpp b12977](https://github.com/ggml-org/llama.cpp/releases/tag/b12977) to convert weights to F16 GGUF and quantize them to Q4_K_M.

### Score an exported model

Serve one model at a time. This PowerShell example assumes the Round 3 export is in `C:\models` and `llama-server.exe` is on the path.

```powershell
llama-server.exe -m "C:\models\merged-round3-e3-Q4_K_M.gguf" --alias study-evidence --host 127.0.0.1 --port 8080 -ngl 0 -t 4 -c 2048 -np 1 --jinja
```

Warm the server with an unrelated synthetic excerpt before measuring latency. In a second terminal, use a fresh output filename for each run to preserve the saved reports.

```powershell
python training/evaluate.py --split validation --output training/runs/local-validation.jsonl
python training/evaluate.py --split test --output training/runs/local-test.jsonl
```

The evaluator streams from `http://127.0.0.1:8080/v1/chat/completions` by default. Set `--endpoint` to match another local port, such as `http://127.0.0.1:18764/v1/chat/completions` in the later notebooks. Use the same settings for both models, including temperature 0, seed 42 and a 32-token cap. Reserve test scoring for the frozen comparison.

### Use the helper in the app

The [app configuration](../backend/config.py) defaults to Ollama at `http://127.0.0.1:11434` with model `study-evidence:latest`. The helper calls Ollama’s native `/api/chat` endpoint on loopback. To try it with the workspace, load the model into Ollama, set `OLLAMA_MODEL` to its local name and enable both `LOCAL_EVIDENCE_ENABLED=1` and `LOCAL_TERM_HELPER_ENABLED=1` before starting FastAPI. A busy worker, invalid copy or six-second timeout leaves the answer unchanged.
