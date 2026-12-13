"""Score held-out term extraction and abstention on a local llama.cpp chat server."""

import argparse
import json
import statistics
import tempfile
import time
from collections import Counter
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request, urlopen

from corpus import is_verbatim_term, load_split, messages, transcript_excerpt


def generate(endpoint, model, max_tokens, timeout, row):
    payload = {
        "model": model,
        "messages": messages(row),
        "temperature": 0,
        "seed": 42,
        "max_tokens": max_tokens,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(endpoint, data=body, headers={
        "Content-Type": "application/json", "Accept": "text/event-stream",
    })
    pieces = []
    first_text = last_text = finish_reason = usage = None
    done = False
    start = time.perf_counter()
    with urlopen(request, timeout=timeout) as response:
        for raw_line in response:
            line = raw_line.decode("utf-8").strip()
            if not line.startswith("data:"):
                continue
            data = line[5:].strip()
            if data == "[DONE]":
                done = True
                break
            event = json.loads(data)
            if event.get("error"):
                raise ValueError(f"model server error: {event['error']}")
            if event.get("usage") is not None:
                usage = event["usage"]
            for choice in event.get("choices", []):
                piece = choice.get("delta", {}).get("content")
                if piece:
                    pieces.append(piece)
                    if piece.strip():
                        last_text = time.perf_counter()
                        if first_text is None:
                            first_text = last_text
                if choice.get("finish_reason"):
                    finish_reason = choice["finish_reason"]
    end = time.perf_counter()
    if not done or finish_reason is None:
        raise ValueError("incomplete chat stream")
    return {
        "prediction": "".join(pieces),
        "finish_reason": finish_reason,
        "first_text_ms": None if first_text is None else round(1000 * (first_text - start), 1),
        "last_text_ms": None if last_text is None else round(1000 * (last_text - start), 1),
        "elapsed_ms": round(1000 * (end - start), 1),
        "usage": usage,
    }


def score_prediction(row, prediction, finish_reason):
    if finish_reason != "stop":
        return "incomplete"
    if prediction == "":
        return "missed_term" if row["terms"] else "correct_abstention"
    if not is_verbatim_term(prediction, transcript_excerpt(row["transcript"])):
        return "invalid"
    if not row["terms"]:
        return "false_hint"
    return "correct_term" if prediction in row["terms"] else "wrong_term"


def evaluate(args):
    rows = load_split(args.split)[:args.limit]
    if not rows:
        raise ValueError(f"{args.split} is empty")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.output.resolve() in {Path(__file__).resolve().parent / "data" / f"{s}.jsonl"
                                 for s in ("train", "validation", "test")}:
        raise ValueError("choose a predictions file outside the corpus")

    results = []
    temporary = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n",
                                            dir=args.output.parent, delete=False)
    path = Path(temporary.name)
    try:
        with temporary as output:
            for row in rows:
                try:
                    result = generate(args.endpoint, args.model, args.max_tokens, args.timeout, row)
                except (HTTPException, OSError, ValueError) as exc:
                    raise RuntimeError(f"{row['id']}: {exc}") from exc
                result.update({
                    "id": row["id"], "split": args.split, "model": args.model,
                    "temperature": 0, "seed": 42, "max_tokens": args.max_tokens,
                    "expected_terms": row["terms"],
                    "verdict": score_prediction(row, result["prediction"], result["finish_reason"]),
                })
                output.write(json.dumps(result, ensure_ascii=False) + "\n")
                results.append(result)
        path.replace(args.output)
    finally:
        path.unlink(missing_ok=True)

    count = len(results)
    scores = Counter(row["verdict"] for row in results)
    positives = sum(bool(row["expected_terms"]) for row in results)
    negatives = count - positives
    latency = statistics.median(row["elapsed_ms"] for row in results)
    print(f"{count} predictions: {scores['correct_term']}/{positives} correct named terms, "
          f"{scores['correct_abstention']}/{negatives} correct abstentions")
    print(f"Missed by abstaining: {scores['missed_term']}, wrong copied terms: {scores['wrong_term']}, "
          f"false hints on no-term cases: {scores['false_hint']}, "
          f"invalid outputs: {scores['invalid']}, incomplete completions: {scores['incomplete']}")
    print(f"Median local request time including abstentions: {latency:.0f} ms")
    print(f"Predictions saved to {args.output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=("validation", "test"), default="validation")
    parser.add_argument("--endpoint", default="http://127.0.0.1:8080/v1/chat/completions")
    parser.add_argument("--model", default="study-evidence", help="alias served by llama-server")
    parser.add_argument("--output", type=Path, required=True, help="JSONL file for this run")
    parser.add_argument("--limit", type=int, help="first N rows of the split for a smoke run")
    parser.add_argument("--max-tokens", type=int, default=32)
    parser.add_argument("--timeout", type=float, default=120, help="socket timeout in seconds")
    args = parser.parse_args()
    if (args.limit is not None and args.limit < 1) or args.max_tokens < 1 or args.timeout <= 0:
        parser.error("limit, max-tokens and timeout must be positive")
    try:
        evaluate(args)
    except (RuntimeError, ValueError, OSError) as exc:
        parser.exit(1, f"Evaluation failed: {exc}\n")


if __name__ == "__main__":
    main()
