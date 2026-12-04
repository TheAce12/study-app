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

## Algorithms page (2026-12-05): ideas 5 and 10 from the feature list

| Feature | Where | Tested |
|---|---|---|
| Pseudocode trace table | `shared/pseudo.ts` (parser + interpreter + `toCpp`), `main/trace.ts` (AI lifts the pseudocode out of a card once), DB v12 `card_traces`, `components/Tracer.tsx`, card tab **Trace**, `pages/AlgorithmsPage.tsx` | Yes, on Linux with a throwaway data folder: 14 programs (box and indented layouts, `pentru` with negative step, `repetă`, `execută…cât timp`, reals, `altfel dacă`) give the same output in the interpreter and in the generated C++ compiled with g++; Fill it in (wrong try counted, Show, Fill in the rest), Watch, C++ → Run tests passed in the app; a seeded BAC card: the AI turned the box layout into clean pseudocode with the same operations and found both inputs; a) 3561902 → 3690 and b) 2024 → 0, checked by hand |
| Algorithm visualizer | `renderer/src/lib/algos.ts` (14 algorithms as frame lists), `components/AlgoViz.tsx` | Yes: every algorithm on its default input and on edge inputs (results checked: primes up to 30, 6 permutations, C(5,3) = 10, fib(5) in 15 calls); screenshots of bars, call tree, stack, sieve grid at 1360 px wide |

Not tested: **Clean up with AI** on the page (uses the same extraction as the card), and anything on Windows.
Study.exe was NOT rebuilt (developed on Linux); the live DB migrates to v12 on the first start of a new build.

## Past papers library (2026-12-05): idea 3 from the feature list

| Part | Where | Tested |
|---|---|---|
| Catalog parsing | `main/library-parse.ts` | Yes, on saved copies of every year page of both sites: 2664 links → 2610 entries (skipped: 21 Pascal, 29 Hungarian/German, 4 odd one-offs from 2012–2013), merged into 859 papers before the dead-link check; 359 found on both sites, merged once; only 2 papers without a barem |
| Dead links | `library.ts` `checkLinks`, DB v13 `library_links` | Yes: HEAD check of all 1468 pro-matematica links found 485 dead (2019–2027 only; 0 in 2010–2018). Without them: 626 papers, and 2026 shows one variant per session, as in reality |
| Fetch + store, page | `library.ts`, `pages/LibraryPage.tsx`, nav **Past papers**, DB v13 | Yes, live in the app with a throwaway data folder: first load read all 3 sources (859 papers); a later load with subiectebac unreachable kept going with pro-matematica and reported the 2 unread pages |
| Study it (import) | `library.ts` `importPaper`, `AddFileInput.identity/intoSession/force` in `service.addFile` | Yes, live: 2026 Model Mate-Info → session filed under Matematică, 10 cards, all 10 with the barem's official solution; paper shows Done; importing it again marked both files duplicate (no AI call) and it stayed Done |

| pbinfo fallback (user OK'd it) | `library-parse.ts` `pbinfoTwin`, `library-seed.json`, `checkLinks` (pbinfo: 1 at a time + 300 ms) | Yes, live with subiectebac unreachable: 67 Informatică papers (36 Mate-Info, 66 with barem; 2015–2019 missing); 2025 June var 1 Mate-Info studied from pbinfo: session under Informatică, 11 cards (4 C++), all 11 with the barem's solution |

subiectebac.ro was refusing connections (from this machine and from another network) since I sent it ~1000 parallel HEAD requests while testing; the app itself never does that. Update restores its papers once it answers.
Only pbinfo's PDF files are fetched (no article pages: their bot check is not worked around). `library-seed.json` would need regenerating only if subiectebac goes away for good and new years must be added.
Not tested: **Again** (force), and anything on Windows.
Study.exe was NOT rebuilt; the live DB migrates to v13 on the first start of a new build.
