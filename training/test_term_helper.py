import io
import json
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest.mock import patch

import corpus
import evaluate
import train_lora


def example(transcript, terms):
    return {"id": "ice-1", "family": "phase-change", "transcript": transcript, "terms": terms}


class CorpusTests(unittest.TestCase):
    def test_model_only_receives_visible_transcript(self):
        prefix = "A" * 308 + ". "
        row = example(prefix + "distributive property applies here.", [])
        roles = corpus.messages(row)
        self.assertEqual([message["role"] for message in roles], ["system", "user"])
        self.assertEqual(roles[1]["content"], prefix.rstrip())
        corpus.validate_record(row)
        with self.assertRaises(ValueError):
            corpus.validate_record({**row, "terms": ["distributive property"]})

    def test_boundary_preserves_a_complete_word_at_character_320(self):
        text = "a" * 312 + " " + "melting"
        self.assertEqual(len(text), 320)
        self.assertEqual(corpus.transcript_excerpt(text + ". Another sentence."), text)
        self.assertEqual(corpus.transcript_excerpt(text + "-point follows."), text[:-8])
        self.assertEqual(corpus.transcript_excerpt("é" * 313 + " ✨ ice."), "é" * 313 + " ✨ ice.")

    def test_gold_terms_are_verbatim_complete_words(self):
        row = example("It is called Newton’s first law of motion, a first-person narrator says.", [])
        for term in ("Newton’s first law of motion", "first-person"):
            corpus.validate_record({**row, "terms": [term]})
        for term in ("newton’s first law of motion", "person", "Newton", "motion, a first-person narrator says.",
                     "Newton’s first law of motion, a", "", "   ", "missing"):
            with self.subTest(term=term), self.assertRaises(ValueError):
                corpus.validate_record({**row, "terms": [term]})
        with self.assertRaises(ValueError):
            corpus.validate_record({**row, "terms": ["first-person", "first-person"]})
        six_words = "law of conservation of angular momentum"
        with self.assertRaises(ValueError):
            corpus.validate_record(example(f"It is the {six_words}.", [six_words]))

    def test_split_checks_use_the_visible_excerpt_and_the_family(self):
        shared = "ice " * 80
        first = example(shared + "from one answer", ["ice"])
        second = {**first, "id": "other", "family": "other", "transcript": shared + "from another"}
        with self.assertRaisesRegex(ValueError, "duplicate"):
            corpus.validate_splits({"train": [first], "test": [second]})
        with self.assertRaisesRegex(ValueError, "family"):
            corpus.validate_splits({"train": [first], "validation": [{**first, "id": "another"}]})

    def test_named_terms_keep_their_punctuation_and_case(self):
        text = "We used Bayes’ theorem in .NET and the Euler–Lagrange equation in C++."
        for term in ("Bayes’ theorem", ".NET", "Euler–Lagrange equation", "C++"):
            with self.subTest(term=term):
                self.assertTrue(corpus.is_verbatim_term(term, text))
        for fragment in ("NET", "Lagrange", "C"):
            with self.subTest(fragment=fragment):
                self.assertFalse(corpus.is_verbatim_term(fragment, text))

    def test_copy_keeps_combining_marks_with_their_word(self):
        for word in ("cafe\u0301", "a\u0323\u0301", "cafe\u0301-au-lait", "कि"):
            with self.subTest(word=word):
                excerpt = f"The named term is {word}."
                self.assertTrue(corpus.is_verbatim_term(word, excerpt))
                self.assertFalse(corpus.is_verbatim_term(word[:-1], excerpt))
        self.assertFalse(corpus.is_verbatim_term("café", "cafe\u0301"))
        self.assertFalse(corpus.is_verbatim_term("\u0301", "A detached \u0301 mark."))

    def test_cutoff_keeps_or_drops_the_entire_accented_word(self):
        word = "cafe\u0323\u0301"
        for split in (4, 5, 6):
            with self.subTest(split=split):
                prefix = "x" * (corpus.MAX_CHARS - split - 1) + " "
                excerpt = corpus.transcript_excerpt(prefix + word + " follows.")
                expected = prefix + word if split == len(word) else prefix.rstrip()
                self.assertEqual(excerpt, expected)


class ScoringTests(unittest.TestCase):
    def test_grades_meaning_against_reviewed_terms_and_abstentions(self):
        row = example("The terms are net force and velocity.", ["net force", "velocity"])
        for prediction, verdict in (("velocity", "correct_term"), ("net force", "correct_term"),
                                    ("", "missed_term"), ("The terms", "wrong_term"),
                                    ("Net force", "invalid"), ("forceful", "invalid"),
                                    (" ", "invalid"), ("net force\nA note", "invalid")):
            with self.subTest(prediction=prediction):
                self.assertEqual(evaluate.score_prediction(row, prediction, "stop"), verdict)
        negative = example("Three multiplies both terms.", [])
        self.assertEqual(evaluate.score_prediction(negative, "", "stop"), "correct_abstention")
        self.assertEqual(evaluate.score_prediction(negative, "both terms", "stop"), "false_hint")
        self.assertEqual(evaluate.score_prediction(negative, "distributive property", "stop"), "invalid")
        self.assertEqual(evaluate.score_prediction(negative, "", "length"), "incomplete")
        self.assertEqual(evaluate.score_prediction(row, "net force", "length"), "incomplete")

    def test_clean_empty_stream_is_scored_and_incomplete_stream_preserves_the_previous_run(self):
        row = example("Three multiplies both terms.", [])
        stop = b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'
        with tempfile.TemporaryDirectory() as temp, patch.object(evaluate, "load_split", return_value=[row]):
            path = Path(temp) / "predictions.jsonl"
            args = Namespace(split="validation", limit=None, output=path, endpoint="http://localhost/test",
                             model="study-evidence", max_tokens=32, timeout=1)
            with patch.object(evaluate, "urlopen", return_value=io.BytesIO(stop + b'data: [DONE]\n\n')):
                evaluate.evaluate(args)
            result = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(result["verdict"], "correct_abstention")
            self.assertEqual(result["prediction"], "")
            self.assertIsNone(result["first_text_ms"])
            with patch.object(evaluate, "urlopen", return_value=io.BytesIO(stop)), self.assertRaises(RuntimeError):
                evaluate.evaluate(args)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), result)


class EncodingTests(unittest.TestCase):
    def test_assistant_loss_includes_only_the_term_and_stop_or_just_stop(self):
        class Tokenizer:
            eos_token_id = 1

            def apply_chat_template(self, messages, *, tokenize, add_generation_prompt):
                if add_generation_prompt:
                    return [8, 9]
                return [8, 9] + [ord(c) for c in messages[-1]["content"]] + [1, 7]

            def decode(self, tokens, **kwargs):
                return "".join(chr(i) for i in tokens)

        for terms, target in ((["melting", "ice"], "melting"), ([], "")):
            with self.subTest(terms=terms):
                encoded = train_lora.encode_answer(example("The ice is melting.", terms), Tokenizer())
                expected = [ord(c) for c in target] + [1]
                self.assertEqual(encoded["input_ids"], [8, 9] + expected)
                self.assertEqual(encoded["labels"], [-100, -100] + expected)


if __name__ == "__main__":
    unittest.main()
