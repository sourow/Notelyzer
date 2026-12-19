# Graph Report - Notelyzer  (2026-12-20)

## Corpus Check
- 72 files · ~28,869 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 2 file(s) not represented in the graph (top: .example 1, .css 1)

## Summary
- 833 nodes · 1670 edges · 53 communities (38 shown, 15 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 67 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `d8e1081c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- backend/tests/test_gemini_voice.py
- backend/tests/test_ask_stream.py
- upload-startup.test.cjs
- ./app.js?v=20261217-upload
- tutor_controller.py
- frontend/assets/js/watcher.js
- frontend/assets/js/document-viewer.js
- backend/tests/test_voice.py
- test_passage_lookup.py
- documents_controller.py
- EvidenceSession
- document_service.py
- pytest
- backend/tests/test_frontend.py
- app.py
- backend/tests/test_upload.py
- backend/tests/live_browser.js
- voice_controller.py
- service/__init__.py
- LivePCM
- auth_service.py
- test_sqlite_storage.py
- document_repository.py
- passage_service.py
- auth_controller.py
- tutor-chat.js
- term_helper.py
- voice-controls.js
- auth.js
- auth.test.cjs
- test_auth.py
- transaction
- test_document_ownership.py
- ref_node_assert
- LiveSession
- migrate_uploads_to_sqlite.py
- db.py
- frontend/tests/document-zoom.test.cjs
- live-evidence.test.cjs
- frontend/tests/call-connection.test.cjs
- frontend/tests/mobile-tools.test.cjs
- test_term_hint.py
- ref_node_fs
- Socket
- InvalidAnchor
- restore_browser.js
- load_document

## God Nodes (most connected - your core abstractions)
1. `transaction()` - 37 edges
2. `register()` - 19 edges
3. `./app.js?v=20261217-upload` - 19 edges
4. `build_context()` - 16 edges
5. `lookup()` - 15 edges
6. `migrate_uploads()` - 14 edges
7. `EvidenceSession` - 14 edges
8. `PassageLookup` - 13 edges
9. `create_document()` - 12 edges
10. `find_passages()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `upload()` --uses--> `DocumentError`  [INFERRED]
  backend/controller/documents_controller.py → backend/service/document_service.py
- `supporting_passage()` --uses--> `PassageRequest`  [INFERRED]
  backend/controller/documents_controller.py → backend/models/passage.py
- `supporting_passage()` --uses--> `DocumentError`  [INFERRED]
  backend/controller/documents_controller.py → backend/service/document_service.py
- `stream_completion()` --indirect_call--> `usage()`  [INFERRED]
  backend/service/ai_service.py → backend/controller/tutor_controller.py
- `__init__()` --indirect_call--> `usage()`  [INFERRED]
  backend/tests/test_ask_stream.py → backend/controller/tutor_controller.py

## Import Cycles
- None detected.

## Communities (53 total, 15 thin omitted)

### Community 0 - "backend/tests/test_gemini_voice.py"
Cohesion: 0.05
Nodes (24): _env(), load_env_file(), Settings, _extract_audio(), GeminiVoiceError, _post(), speak(), _bearer() (+16 more)

### Community 1 - "backend/tests/test_ask_stream.py"
Cohesion: 0.05
Nodes (32): event_stream(), event_stream(), client_error_message(), _get_client(), stream_completion(), stream_with_fallback(), append_exchange(), _fake_completion() (+24 more)

### Community 2 - "upload-startup.test.cjs"
Cohesion: 0.18
Nodes (5): assert, fs, path, { test }, vm

### Community 3 - "./app.js?v=20261217-upload"
Cohesion: 0.21
Nodes (15): getCurrentDocument(), parseError(), upload(), ./app.js?v=20261217-upload, docTitle, fileInput, handleUpload(), restoreCurrentDocument() (+7 more)

### Community 4 - "tutor_controller.py"
Cohesion: 0.07
Nodes (26): ask(), ask_crop(), _load_document(), term_hint(), usage(), TermHintRequest, TermHintResponse, AskRequest (+18 more)

### Community 5 - "frontend/assets/js/watcher.js"
Cohesion: 0.10
Nodes (37): cancelDebounce(), cancelStroke(), clusterStrokes(), container(), contextSnapshot(), cssToCanvas(), DEBOUNCE_MS, describeCluster() (+29 more)

### Community 6 - "frontend/assets/js/document-viewer.js"
Cohesion: 0.10
Nodes (30): canvas, canvasCtx, clearQualitySource(), closeDocument(), container, endTouchSelection(), fitScale(), hint (+22 more)

### Community 7 - "backend/tests/test_voice.py"
Cohesion: 0.14
Nodes (10): _FakeResponse, test_speak_includes_voice_when_set(), fake_post(), test_speak_provider_error_is_client_safe(), test_speak_returns_audio(), fake_post(), test_transcribe_empty_transcript_is_502(), test_transcribe_provider_error_is_client_safe() (+2 more)

### Community 8 - "test_passage_lookup.py"
Cohesion: 0.08
Nodes (28): authenticated_user_id(), isolated_sqlite_database(), make_document(), create(), real_clients(), test_live_workspace(), fixture(), index() (+20 more)

### Community 9 - "documents_controller.py"
Cohesion: 0.25
Nodes (4): _max_bytes(), supporting_passage(), upload(), detect_type()

### Community 10 - "EvidenceSession"
Cohesion: 0.11
Nodes (10): EvidenceSession, PassageLookup, post(), validArgs(), validPassages(), assert, passage, result (+2 more)

### Community 11 - "document_service.py"
Cohesion: 0.21
Nodes (5): content_type_for(), DocumentError, extract_pdf_pages(), resolve_source(), store_upload()

### Community 12 - "pytest"
Cohesion: 0.22
Nodes (4): test_document_tool_requires_server_and_browser_opt_in(), test_live_token_failures(), test_single_use_live_token(), issue()

### Community 13 - "backend/tests/test_frontend.py"
Cohesion: 0.19
Nodes (5): _relative_specs(), test_login_page_and_assets_load(), test_module_graph_loads(), test_voice_ui_wired(), test_watcher_ui_wired()

### Community 15 - "backend/tests/test_upload.py"
Cohesion: 0.17
Nodes (7): _pdf_bytes(), _png_bytes(), test_file_served(), test_unicode_filename_ok(), test_unreadable_upload_rejected_without_storage(), test_upload_pdf_ok(), test_upload_png_returns_image_doc_type()

### Community 16 - "backend/tests/live_browser.js"
Cohesion: 0.16
Nodes (12): assert(), checkHybrid(), ask(), delay(), emit(), hintReplies, hintRequests, lookups (+4 more)

### Community 17 - "voice_controller.py"
Cohesion: 0.14
Nodes (5): live_token(), speak(), transcribe(), SpeakRequest, require_same_origin()

### Community 20 - "auth_service.py"
Cohesion: 0.13
Nodes (18): AccountExists, _create_session(), get_user_by_session(), _hash_password(), login(), logout(), _normalize_email(), _password_matches() (+10 more)

### Community 23 - "test_sqlite_storage.py"
Cohesion: 0.18
Nodes (14): get_file(), create_document(), iter_source_chunks(), source_metadata(), create_source(), payload(), test_database_sidecar_limit_is_enforced(), test_expiry_and_cascade_deletion() (+6 more)

### Community 24 - "document_repository.py"
Cohesion: 0.15
Nodes (15): current_document(), claim_migration(), append_turn(), _append_turns(), current_document(), _document_payload(), import_document(), import_usage() (+7 more)

### Community 25 - "passage_service.py"
Cohesion: 0.19
Nodes (10): Passage, PassageRequest, PassageResult, _check_deadline(), _continues_word(), find_passages(), _page_texts(), _span_words() (+2 more)

### Community 26 - "auth_controller.py"
Cohesion: 0.22
Nodes (9): login(), logout(), me(), register(), require_user(), _set_session_cookie(), LoginRequest, RegisterRequest (+1 more)

### Community 27 - "tutor-chat.js"
Cohesion: 0.17
Nodes (14): addBubble(), ask(), citedPassages(), collapseButton, finishAnswer(), input, messages, pageReference (+6 more)

### Community 28 - "term_helper.py"
Cohesion: 0.16
Nodes (6): _chat_url(), _completion(), _corpus(), extract_term(), test_busy_request_skips_and_timeout_releases_slot(), scenario()

### Community 29 - "voice-controls.js"
Cohesion: 0.19
Nodes (12): connectionLabel, connectionPill, fullPage, getSession(), markParts(), mic, pageParts(), sharePage() (+4 more)

### Community 30 - "auth.js"
Cohesion: 0.26
Nodes (11): authenticate(), accountEmail, authError, logoutButton, getCurrentUser(), login(), logout(), parseResponse() (+3 more)

### Community 31 - "auth.test.cjs"
Cohesion: 0.20
Nodes (11): assert, authSandbox(), bootstrapSandbox(), elements(), fs, loginSandbox(), path, runBootstrap() (+3 more)

### Community 32 - "test_auth.py"
Cohesion: 0.24
Nodes (8): client(), _register(), test_authenticated_user_can_use_existing_routes(), test_duplicate_normalized_email_returns_409(), test_login_rejects_bad_credentials_and_rotates_valid_sessions(), test_logout_clears_cookie_and_revokes_server_session(), test_register_returns_public_user_and_session_cookie(), test_secure_cookie_is_used_on_https()

### Community 33 - "transaction"
Cohesion: 0.23
Nodes (10): lifespan(), cleanup(), delete_file(), transaction(), delete_document(), sweep_expired(), _create_old_database(), test_expiry_sweep_preserves_persistent_document_only() (+2 more)

### Community 34 - "test_document_ownership.py"
Cohesion: 0.36
Nodes (9): _pdf_bytes(), _register(), test_foreign_document_file_delete_and_passage_return_404(), test_foreign_tutor_requests_stop_before_provider(), test_history_and_usage_are_scoped_to_their_owner(), test_live_legacy_migration_requires_an_existing_owner(), test_unowned_legacy_source_is_not_served(), test_upload_stores_authenticated_owner_and_is_persistent() (+1 more)

### Community 35 - "ref_node_assert"
Cohesion: 0.18
Nodes (6): assert, { test }, assert, fs, path, { test }

### Community 37 - "migrate_uploads_to_sqlite.py"
Cohesion: 0.31
Nodes (5): main(), migrate_uploads(), _source_for(), usage_summary(), test_usage_migration_is_idempotent()

### Community 38 - "db.py"
Cohesion: 0.24
Nodes (4): _database_path(), migration_complete(), _table_columns(), _upgrade_auth_schema()

### Community 39 - "frontend/tests/document-zoom.test.cjs"
Cohesion: 0.20
Nodes (6): assert, fs, path, setup(), { test }, vm

### Community 40 - "live-evidence.test.cjs"
Cohesion: 0.22
Nodes (7): assert, fs, loadCitations(), path, source(), { test }, vm

### Community 41 - "frontend/tests/call-connection.test.cjs"
Cohesion: 0.22
Nodes (6): assert, fs, path, setup(), { test }, vm

### Community 42 - "frontend/tests/mobile-tools.test.cjs"
Cohesion: 0.22
Nodes (6): assert, fs, harness(), path, { test }, vm

### Community 43 - "test_term_hint.py"
Cohesion: 0.33
Nodes (3): answer(), test_hint_matches_the_training_contract(), test_unusable_completions_are_optional()

## Knowledge Gaps
- **15 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `EvidenceSession` connect `EvidenceSession` to `ref_node_assert`, `voice-controls.js`?**
  _High betweenness centrality (0.027) - this node is a cross-community bridge._
- **Should `backend/tests/test_gemini_voice.py` be split into smaller, more focused modules?**
  _Cohesion score 0.05201636469900643 - nodes in this community are weakly interconnected._
- **Why does `./app.js?v=20261217-upload` connect `./app.js?v=20261217-upload` to `frontend/assets/js/watcher.js`, `frontend/assets/js/document-viewer.js`, `tutor-chat.js`, `voice-controls.js`, `auth.js`?**
  _High betweenness centrality (0.018) - this node is a cross-community bridge._
- **Should `backend/tests/test_ask_stream.py` be split into smaller, more focused modules?**
  _Cohesion score 0.053005464480874315 - nodes in this community are weakly interconnected._
- **Should `tutor_controller.py` be split into smaller, more focused modules?**
  _Cohesion score 0.07215686274509804 - nodes in this community are weakly interconnected._
- **Should `frontend/assets/js/watcher.js` be split into smaller, more focused modules?**
  _Cohesion score 0.10241820768136557 - nodes in this community are weakly interconnected._
- **Should `frontend/assets/js/document-viewer.js` be split into smaller, more focused modules?**
  _Cohesion score 0.09915966386554621 - nodes in this community are weakly interconnected._