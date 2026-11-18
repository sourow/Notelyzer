"""config .env loader: uvicorn does not read .env itself, so Settings loads it.

Hermetic: monkeypatch restores os.environ after every test (SKILL.md §4).
"""
import os

from config import load_env_file


def test_load_env_file_sets_missing_keys(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "DEMO_TEST_KEY=abc123\n# comment line\n\nBROKEN LINE NO EQUALS\n",
        encoding="utf-8",
    )
    monkeypatch.delenv("DEMO_TEST_KEY", raising=False)
    load_env_file(env_file)
    assert os.environ["DEMO_TEST_KEY"] == "abc123"


def test_load_env_file_never_clobbers_existing(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text("DEMO_TEST_KEY=from-file\n", encoding="utf-8")
    monkeypatch.setenv("DEMO_TEST_KEY", "from-shell")
    load_env_file(env_file)
    assert os.environ["DEMO_TEST_KEY"] == "from-shell"


def test_load_env_file_quoted_value(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text('DEMO_TEST_KEY="quoted value"\n', encoding="utf-8")
    monkeypatch.delenv("DEMO_TEST_KEY", raising=False)
    load_env_file(env_file)
    assert os.environ["DEMO_TEST_KEY"] == "quoted value"


def test_load_env_file_missing_file_is_fine(tmp_path):
    load_env_file(tmp_path / "does-not-exist.env")  # must not raise
