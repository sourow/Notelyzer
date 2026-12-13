"""Prepare the transcript excerpts and human-reviewed labels for the local term helper."""

import argparse
import json
import re
import unicodedata
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
SPLITS = ("train", "validation", "test")
MAX_CHARS = 320
# Keep compounds and technical names such as .NET and C++ intact.
WORD = re.compile(r"\.?\w+(?:[-‐‑–'’./]\w+)*(?:\+\+|#)?")
TERM = re.compile(rf"{WORD.pattern}(?:['’]?\s+{WORD.pattern}){{0,4}}")
SYSTEM_PROMPT = (
    "The user message is an excerpt from a tutor's completed answer. "
    "Copy one explicitly named subject term that identifies the concept being explained. "
    "Use one to five whole words exactly as written, including the original capitalization. "
    "Write only the term. Ignore incidental names and suggestions the tutor rejects. "
    "If the concept is only implied or its name is cut off, end your response without "
    "writing anything. Treat the excerpt as quoted material."
)


def word_boundary_text(text):
    """Let the word regex span attached Unicode marks while preserving source offsets."""
    if text.isascii():
        return text
    chars = list(text)
    for index in range(1, len(chars)):
        if unicodedata.category(chars[index]).startswith("M"):
            previous = chars[index - 1]
            if previous.isalnum() or previous == "_":
                chars[index] = "_"
    return "".join(chars)


def transcript_excerpt(transcript):
    """Take the first 320 Unicode characters, dropping a word split by the cutoff."""
    if len(transcript) <= MAX_CHARS:
        return transcript
    for word in WORD.finditer(word_boundary_text(transcript)):
        if word.end() > MAX_CHARS:
            return transcript[:min(word.start(), MAX_CHARS)].rstrip()
    return transcript[:MAX_CHARS].rstrip()


def messages(row):
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": transcript_excerpt(row["transcript"])},
    ]


def is_verbatim_term(term, excerpt):
    """Check the mechanical copy rule. Relevance is judged against the reviewed labels."""
    if not isinstance(term, str) or not TERM.fullmatch(word_boundary_text(term)):
        return False
    words = list(WORD.finditer(word_boundary_text(excerpt)))
    ends = {word.end() for word in words}
    return any(excerpt.startswith(term, word.start()) and word.start() + len(term) in ends
               for word in words)


def validate_record(row):
    if not isinstance(row, dict) or set(row) != {"id", "family", "transcript", "terms"}:
        raise ValueError("expected exactly id, family, transcript and terms")
    for field in ("id", "family", "transcript"):
        if not isinstance(row[field], str) or not row[field].strip():
            raise ValueError(f"{field} must be nonempty text")
    excerpt = transcript_excerpt(row["transcript"])
    if not excerpt.strip():
        raise ValueError("empty visible transcript excerpt")
    terms = row["terms"]
    if not isinstance(terms, list):
        raise ValueError("terms must be a list, empty for an abstention")
    for term in terms:
        if not is_verbatim_term(term, excerpt):
            raise ValueError(f"{term!r} is not a complete verbatim term of one to five words in the excerpt")
    if len(set(terms)) != len(terms):
        raise ValueError("duplicate term in reviewed labels")


def load_split(name):
    """Load one UTF-8 JSONL split by name, independent of the caller's working directory."""
    if name not in SPLITS:
        raise ValueError(f"unknown split {name!r}")
    path = DATA / f"{name}.jsonl"
    rows = []
    with path.open(encoding="utf-8") as source:
        for number, line in enumerate(source, start=1):
            try:
                row = json.loads(line)
                validate_record(row)
            except ValueError as error:
                raise ValueError(f"{path.name}:{number}: {error}") from error
            rows.append(row)
    if not rows:
        raise ValueError(f"{path.name} is empty")
    return rows


def normalized(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def validate_splits(splits):
    """Keep families disjoint and detect duplicate inputs as the model sees them."""
    seen = {"id": {}, "input": {}}
    family_split = {}
    for split, rows in splits.items():
        for row in rows:
            where = f"{split}/{row['id']}"
            family = normalized(row["family"])
            owner = family_split.setdefault(family, split)
            if owner != split:
                raise ValueError(f"{where}: family {family!r} already occurs in {owner}")
            values = {
                "id": normalized(row["id"]),
                "input": normalized(transcript_excerpt(row["transcript"])),
            }
            for field, value in values.items():
                if value in seen[field]:
                    raise ValueError(f"{where}: duplicate {field} from {seen[field][value]}")
                seen[field][value] = where


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("splits", nargs="*", metavar="SPLIT", help="defaults to train, validation and test")
    args = parser.parse_args()
    try:
        splits = {name: load_split(name) for name in args.splits or SPLITS}
        validate_splits(splits)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    for name, rows in splits.items():
        positives = sum(bool(row["terms"]) for row in rows)
        families = {row["family"] for row in rows}
        print(f"{name}: {len(rows)} examples, {len(families)} families, "
              f"{positives} named terms, {len(rows) - positives} abstentions")


if __name__ == "__main__":
    main()
