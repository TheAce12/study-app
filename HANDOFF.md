# Handoff: remaining features (4 phases)

Progress note for the build of the 19 remaining features, so work can resume after an interruption.
Rules: single-user and local; test on a copy (`STUDY_DATA_DIR=<copy>`), never write to the live DB while
Study.exe runs; rebuild `Study.exe` only when it is not running (it now hides to the tray on close:
quit it from the tray icon's menu). The user commits; don't commit.

## Phase 1: done (2026-12-03)

| # | Feature | Where | Tested |
|---|---|---|---|
| 1 | Mistake journal + weekly grouping | `main/mistakes.ts`, DB v9 (`mistakes`, `mistake_digests`), `pages/MistakesPage.tsx`, sidebar "Mistakes" | Yes, on a copy: v9 migration moved 5 old wrong attempts in; page tagged them (AI); a new wrong attempt was tagged "regula i² = -1 ignorată"; "Group this week" made 4 groups with explanation + advice |
| 2 | Whiteboard check feeds the journal | `Check my work` (built earlier) + `journalBoardCheck` after the tutor's reply | Yes: a board with a wrong line became a `whiteboard` entry "termen liber calculat greșit" |
| 3 | Quick capture | `main/capture.ts` (tray, global shortcut, overlay window on `#capture`), `components/CaptureOverlay.tsx`, Settings > Quick capture | Yes: real Ctrl+Shift+S keystroke opened the overlay, a drag captured 700×330 px, a session auto-started, the AI made a card |
| 4 | Hint ladder | `service.nextHint`, `cards.hints` (JSON), Hint button in the card, weak topics count hints (½ each) | Yes: 2 hints, the second clearly stronger; weak topics show "Hints 2" |

Defaults: capture shortcut **Ctrl+Shift+S** (Settings can change it); **close to tray on**; last week's mistake
grouping builds automatically (checked 90 s after start, then every 6 h); hints have 5 strengths.
Other pages open cards through `openCard()` (`lib/api.ts`), which App renders as a sheet.
New IPC goes through the generic `window.api.call(channel, ...)` with typed wrappers in `lib/api.ts`.

Study.exe rebuilt with Phase 1 (2026-12-03 ~15:35). The live DB migrates to v9 on first start (backup `before-v9`).

## Phase 2: done (2026-12-03)

| # | Feature | Where | Tested |
|---|---|---|---|
| 5 | Flashcards, SM-2 review, daily queue | `main/review.ts`, DB v10 (`flashcards`, `flashcard_reviews`), `pages/ReviewPage.tsx` (sidebar "Review" with due badge), card buttons "Add to review" / "Make flashcards" | Yes: 4 flashcards made on their own from weak exercises; Space shows the answer; keys 1-4 grade (Good -> 1 day, Again -> back in 10 min); AI made 6 flashcards from a card |
| 6 | Another exercise like this | `main/generate.ts`, card button + optional wish ("harder…") | Yes: f(x)=3x+7 variant, answer a=-2 checked by hand; opens hidden-answer card marked "generated practice" |
| 7 | Exam planner | `main/planner.ts`, `main/mastery.ts`, `pages/PlannerPage.tsx`, DB `plans` | Yes: exam "BAC Matematică 2027-06-29" (208 days), AI 7-day plan with review/practice/learn/mock blocks |
| 8 | Export to Obsidian | `main/obsidian.ts`, Settings > Obsidian (vault folder, folder name "Study", auto after each session) | Yes, to a test vault: 26 linked notes (cards with collapsed answer/barem/steps callouts, sessions, topics, subjects, index); 2nd export: 0 written, 26 unchanged |

Defaults: 15 new flashcards a day; automatic flashcards for every material card and every exercise with a wrong
attempt, a reveal without solving, or a hint; Obsidian folder "Study" inside the vault, auto-export off;
the plan is remade once a day when the Planner opens (Remake with wishes any time); daily goal 90 min feeds the plan.
The Study page now opens cards through the shared sheet too (one sheet app-wide).

Study.exe rebuilt with Phase 2 (2026-12-03 ~16:05; live DB migrates to v10 on first start).

## Phase 3: done (2026-12-03)

| # | Feature | Where | Tested |
|---|---|---|---|
| 9 | Mock test | `main/mock.ts`, DB v11 `mock_tests`, `pages/MockPage.tsx` (sidebar "Mock test") | Yes: 3 questions, 5 min; one answer typed in the UI, one wrong, one blank; graded correct / wrong / no answer with feedback, 33%, "De recapitulat: …", report kept in Past tests |
| 10 | Topic mastery map | `main/mastery.ts`, `components/MasteryMap.tsx` (Stats page) | Yes: 10 topic tiles, red 0% to green 98%, faded when not practised |
| 11 | Formula sheet | `main/formulas.ts`, DB `formula_sheets`, `pages/FormulasPage.tsx` (sidebar "Formulas") | Yes: Matematică sheet from 19 cards (45 s), edit + preview, Export .md, Export PDF (3-page A4, print layout, checked by eye) |
| 12 | Phone photo inbox | `main/inbox.ts`, DB `inbox_seen`, Settings > Phone photo inbox | Yes: photo already in the folder skipped; a new one imported within 1 s (watch) and made into cards |
| 13 | Batch import | `main/inbox.ts`, DB `import_batches`, `files.batch_id`; Sessions > "Import a folder…" or drop a folder on the window | Yes: folder with a PDF + an image in a subfolder: 2 own sessions, both done, filed under Matematică; progress panel on Sessions |
| 14 | Lecture audio | `workers/whisper.worker.ts` (transformers.js + ONNX WASM shipped with the app), `components/LectureAudio.tsx`, `service.addLecture` | Partly: WAV decoded to 16 kHz, consent screen shows (Small ~250 MB / Base ~80 MB), worker module loads; **the model download and a real transcription were NOT run** (needs the user's OK to download) |

Defaults: mock test 10 questions, 60 min, "Fill with new exercises" on (max 6 AI variants); formula sheet opens on the subject
with most cards; inbox off until a folder is set, existing photos skipped (button to import them), files never moved;
batch import max 200 files, each file its own stopped session; Whisper model Small, language Romanian.
New npm dev dependency: `@huggingface/transformers` (install scripts of onnxruntime-node/protobufjs not allowed, not needed).
CSP: added 'wasm-unsafe-eval' and worker-src blob:.

Study.exe rebuilt with Phase 3 (2026-12-03 ~16:05; live DB migrates to v11 on first start).

## Phase 4: parked (2026-12-03)

The user said Phase 4 is not needed right now. Its code (focus mode, daily goal reminder, weekly reports, global search,
backups) is in `parked-phase4/` (outside `src`, not compiled, not tested); see its README to bring it back.
