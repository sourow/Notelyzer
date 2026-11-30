# Graph Report - Notelyzer  (2026-11-29)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 485 nodes · 856 edges · 23 communities (16 shown, 7 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 39 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `2e475878`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- demo/frontend/assets/js/voice-controls.js
- frontend/assets/js/voice-controls.js
- fastapi_testclient
- httpx
- demo/backend/tests/test_gemini_voice.py
- demo/frontend/assets/js/watcher.js
- frontend/assets/js/watcher.js
- backend/tests/test_ask_stream.py
- demo/backend/tests/test_ask_stream.py
- demo/frontend/assets/js/document-viewer.js
- frontend/assets/js/document-viewer.js
- backend/tests/test_voice.py
- demo/backend/tests/test_voice.py
- backend/tests/test_ask_crop.py
- demo/backend/tests/test_ask_crop.py
- backend/controller/tutor_controller.py
- demo/backend/controller/tutor_controller.py
- backend/service/document_service.py
- backend/tests/test_gemini_voice.py
- json

## God Nodes (most connected - your core abstractions)
1. `build_context()` - 16 edges
2. `LiveSession` - 11 edges
3. `_make_doc()` - 10 edges
4. `_FakeResponse` - 9 edges
5. `speak()` - 9 edges
6. `ask_crop()` - 9 edges
7. `append()` - 9 edges
8. `_pages()` - 9 edges
9. `load_env_file()` - 8 edges
10. `store_upload()` - 8 edges

## Surprising Connections (you probably didn't know these)
- `speak()` --uses--> `SpeakRequest`  [INFERRED]
  backend/controller/voice_controller.py → backend/models/voice.py
- `__init__()` --indirect_call--> `usage()`  [INFERRED]
  backend/tests/test_ask_stream.py → backend/controller/tutor_controller.py
- `ask()` --uses--> `AskRequest`  [INFERRED]
  backend/controller/tutor_controller.py → backend/models/tutor.py
- `upload()` --uses--> `DocumentError`  [INFERRED]
  backend/controller/documents_controller.py → backend/service/document_service.py
- `usage()` --calls--> `summarize()`  [EXTRACTED]
  backend/controller/tutor_controller.py → backend/service/usage_logger.py

## Import Cycles
- None detected.

## Communities (23 total, 7 thin omitted)

### Community 0 - "demo/frontend/assets/js/voice-controls.js"
Cohesion: 0.06
Nodes (20): live_token(), speak(), transcribe(), _extract_audio(), GeminiVoiceError, _post(), speak(), _bearer() (+12 more)

### Community 1 - "frontend/assets/js/voice-controls.js"
Cohesion: 0.07
Nodes (26): event_stream(), event_stream(), usage(), client_error_message(), _get_client(), stream_completion(), stream_with_fallback(), _api_error() (+18 more)

### Community 2 - "fastapi_testclient"
Cohesion: 0.05
Nodes (28): envFile, assert, fs, path, setup(), { test }, vm, assert (+20 more)

### Community 3 - "httpx"
Cohesion: 0.07
Nodes (34): parseError(), speakText(), transcribeAudio(), upload(), docTitle, fileInput, handleUpload(), tutorContext (+26 more)

### Community 4 - "demo/backend/tests/test_gemini_voice.py"
Cohesion: 0.08
Nodes (17): _env(), load_env_file(), Settings, ask(), ask_crop(), _load_document(), _pages_path(), AskRequest (+9 more)

### Community 5 - "demo/frontend/assets/js/watcher.js"
Cohesion: 0.10
Nodes (37): cancelDebounce(), cancelStroke(), clusterStrokes(), container(), contextSnapshot(), cssToCanvas(), DEBOUNCE_MS, describeCluster() (+29 more)

### Community 6 - "frontend/assets/js/watcher.js"
Cohesion: 0.10
Nodes (30): canvas, canvasCtx, clearQualitySource(), closeDocument(), container, endTouchSelection(), fitScale(), hint (+22 more)

### Community 7 - "backend/tests/test_ask_stream.py"
Cohesion: 0.14
Nodes (10): _FakeResponse, test_speak_includes_voice_when_set(), fake_post(), test_speak_provider_error_is_client_safe(), test_speak_returns_audio(), fake_post(), test_transcribe_empty_transcript_is_502(), test_transcribe_provider_error_is_client_safe() (+2 more)

### Community 8 - "demo/backend/tests/test_ask_stream.py"
Cohesion: 0.26
Nodes (12): build_context(), _clamp(), _pages(), test_clamp_lower_edge(), test_clamp_upper_edge(), test_history_trimmed_to_six_turns(), test_no_text_page_emits_hint(), test_page_window_includes_neighbors() (+4 more)

### Community 9 - "demo/frontend/assets/js/document-viewer.js"
Cohesion: 0.18
Nodes (5): _max_bytes(), upload(), detect_type(), DocumentError, store_upload()

### Community 10 - "frontend/assets/js/document-viewer.js"
Cohesion: 0.28
Nodes (10): _fake_completion(), _make_doc(), _post_crop(), _sse_events(), test_ask_crop_error_is_client_safe(), test_ask_crop_falls_back_to_text_when_no_vision(), test_ask_crop_rejects_non_image(), test_ask_crop_rejects_oversize() (+2 more)

### Community 11 - "backend/tests/test_voice.py"
Cohesion: 0.16
Nodes (4): get_file(), content_type_for(), extract_pdf_pages(), resolve_source()

### Community 12 - "demo/backend/tests/test_voice.py"
Cohesion: 0.17
Nodes (3): health(), test_live_token_failures(), test_single_use_live_token()

### Community 13 - "backend/tests/test_ask_crop.py"
Cohesion: 0.19
Nodes (4): _relative_specs(), test_module_graph_loads(), test_voice_ui_wired(), test_watcher_ui_wired()

### Community 15 - "backend/controller/tutor_controller.py"
Cohesion: 0.21
Nodes (7): _pdf_bytes(), _png_bytes(), test_file_served(), test_unicode_filename_ok(), test_unreadable_upload_rejected_without_storage(), test_upload_pdf_ok(), test_upload_png_returns_image_doc_type()

### Community 16 - "demo/backend/controller/tutor_controller.py"
Cohesion: 0.24
Nodes (6): delay(), emit(), openMic, send(), sent, until()

## Knowledge Gaps
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `build_context()` connect `demo/backend/tests/test_ask_stream.py` to `demo/backend/tests/test_gemini_voice.py`?**
  _High betweenness centrality (0.030) - this node is a cross-community bridge._
- **Should `demo/frontend/assets/js/voice-controls.js` be split into smaller, more focused modules?**
  _Cohesion score 0.06033182503770739 - nodes in this community are weakly interconnected._
- **Should `frontend/assets/js/voice-controls.js` be split into smaller, more focused modules?**
  _Cohesion score 0.06588235294117648 - nodes in this community are weakly interconnected._
- **Should `fastapi_testclient` be split into smaller, more focused modules?**
  _Cohesion score 0.050980392156862744 - nodes in this community are weakly interconnected._
- **Should `httpx` be split into smaller, more focused modules?**
  _Cohesion score 0.06612244897959184 - nodes in this community are weakly interconnected._
- **Should `demo/backend/tests/test_gemini_voice.py` be split into smaller, more focused modules?**
  _Cohesion score 0.07610993657505286 - nodes in this community are weakly interconnected._
- **Should `demo/frontend/assets/js/watcher.js` be split into smaller, more focused modules?**
  _Cohesion score 0.10241820768136557 - nodes in this community are weakly interconnected._