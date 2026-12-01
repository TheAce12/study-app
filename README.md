# Study

A personal desktop study tracker with a Socratic AI tutor. It runs on your own PC (built and tested on Windows 11), stores everything locally, and does all its AI work through your logged-in **Claude Code** subscription. It needs no API key.

- **Sessions:** subject, topic, notes with math, and a Start/Stop timer. Click the time to edit it (`1:20:00`, `1h 20m` or `80`).
- **Files to cards:** drag & drop, paste a screenshot (Ctrl+V), or use **Add files…**. PDFs and images (PNG/JPG/GIF/WEBP) are supported. The file joins the running session; if none is running, one starts and the AI fills in the subject. It reuses an existing subject when one fits and otherwise creates one. You can change it any time; the **AI** badge marks an AI pick.
- **Cards:** an exercise file gives one card per exercise, holding the problem in LaTeX, the final answer and worked steps. A study-material file gives a summary and a detailed explanation per concept. The answer stays blurred until you click it.
- **Sub-parts:** an exercise with a), b), c)... gets one section per part, each with its own statement, answer box with **Check** (the AI judges only that part; for "arătați că" parts it judges your working), its own attempt history and its own blurred answer. Tiles show progress ("1/3 parts"), and a card counts as solved when every part is. Cards made before this feature are split the first time you open them (a few seconds, one short AI call; no call when there are no sub-parts).
- **Barem (answer keys):** a BAC "barem de evaluare și de notare" (or any solutions file) makes no cards. It's recognised during title detection, and its solutions are attached to the exercise cards of the same test (same year, session, profile and variant), in either order: a barem added first waits and attaches as soon as the subject's cards exist. Each card gets a green **Barem (official solution)** section with the barem's points per step, behind the same reveal as the worked steps. The barem's answers become the reference for **Check** and the tutor. Files processed before this feature whose title says "barem" are converted on the next start: the solutions are attached, your attempts, chats and reveals move to the matching subject card, and only then are the barem's own cards removed.
- **Programming (BAC Informatică, C++):** when the AI reads a computer science paper, it marks "write a program / subprogram" exercises as C++. They get a starter template (for a subprogram: its header plus a small test `main` labelled "nu se cere la examen"), the statement's examples as runnable tests, and the input file name if the program reads one (e.g. `bac.txt`). The card then has a small IDE: a VS Code-style editor (CodeMirror 6, One Dark colours, line numbers, bracket matching, auto-indent, Tab, **Ctrl+Enter** runs), an Input pane (keyboard, or a file name, whose contents are written to that file for the run), Output with exit code and timings, **Run tests** (✓/✗ with expected vs. actual output), and **Check with AI**, which judges correctness, edge cases and BAC efficiency without writing the fix. Your code is saved as you type, and the tutor sees it. The **Code** page in the sidebar is a free playground. Code blocks in solutions and the tutor's replies use the same colours (highlight.js).
- **Compiler:** your g++ (found via PATH, then the usual MSYS2/MinGW folders; you can set a path in Settings). Builds use `-std=c++17 -O2 -Wall -static`, so programs don't need MinGW's DLLs. Each distinct source is compiled once into `%APPDATA%\study-app\run\` (builds older than 7 days are removed at startup), runs have a 5-second limit that kills the whole process tree, and output is capped at 256 KB. Compile errors are listed as `line:col` and clicking one jumps to that line. Font ligatures are off, so `>>` and `<=` look the way you write them on paper. (`src/main/runner.ts`, `src/renderer/src/components/CodeWorkspace.tsx`.)
- **Deleting cards:** right-click a card → **Delete card** (asks first; deletes its attempts and tutor chat too).
- **Card detail:** worked steps hidden until revealed, an attempt box (the AI says correct/partial/incorrect without giving the answer away), and a tutor chat. The **Card / Source file** switch at the top swaps the left side for the original PDF, opened at the page the exercise is on, so you can see the original (and any figure) next to the tutor.
- **Viewing files:** click a file in the session (or **View**) to open it inside the app. PDFs use Chromium's built-in viewer (pages, zoom, search, rotate, print). **Open in default app** is still there.
- **Tutor:** asks Socratic questions and gives the answer only when you ask for it. It uses your `teach-me` skill and draws diagrams following your `visualize` skill. Diagrams show inline in the chat. Each card keeps its own chat history.
- **Copying math:** anything you copy from the app's rendered math comes out as LaTeX (`$…$`), not KaTeX's flattened text. **Click a matrix** to copy just that matrix, even when it shares an equation with others; it's outlined on hover and a "Matrix copied" tag confirms the copy. Pasted into a math box (attempt, ∑ Math), it becomes a real editable matrix. Pasted into the tutor chat or notes, it renders as a matrix. (`src/renderer/src/lib/rich.ts`: matrices are tagged with KaTeX `\htmlData`, and a document `copy` handler swaps rendered math for its source.)
- **Math:** KaTeX rendering. MathLive input with a virtual keyboard (fractions, radicals, powers, Greek…) in the attempt box. In notes and the tutor chat, use **∑ Math** or **Ctrl+M** to insert inline math into the text.
- **Language:** the app's interface is in English. Everything the AI writes (cards, worked steps, answer feedback, tutor replies, subject and topic names) is in Romanian. Problem statements keep their original Romanian wording.
- **Already-done tests:** each file's title is detected (e.g. "Examenul de bacalaureat național 2024 – Proba E. c) Matematică M_mate-info – Simulare – Varianta 3") and shown instead of the file name. If you add a test you already did in an earlier session, the app stops before solving it and warns you. You can then open the earlier session, study it again, or remove the file. See "Duplicate detection" below.
- **Stats:** time per subject by week or month, a 12-month heatmap, current and longest streak, a "Practice tests done" list, and weak topics. A weak topic is one with cards revealed without a correct attempt, or with wrong attempts. The **Sessions** page has a searchable history.

## Setup

Requirements:
- Node.js 22 or newer (tested with Node 26) and npm.
- Claude Code installed and logged in with your subscription. Check that `claude` works in a terminal; if it asks you to log in, run `claude` once and log in.

```powershell
cd E:\Projects\study-app
```
```powershell
npm install
```
```powershell
npm run dev
```

`npm install` also runs `electron-rebuild` for `better-sqlite3` (see `postinstall`). `package.json` → `allowScripts` already approves that package's install script. Electron downloads its binary the first time it starts.

Other scripts: `npm run build` (production bundle into `out/`), `npm start` (runs the built bundle), `npm run typecheck`.

## The .exe

```powershell
npm run dist
```

This builds `dist\win-unpacked\Study.exe` (electron-builder, `win.target: dir`; no installer, not code-signed). Close the app before rebuilding, because Windows locks a running exe. The desktop shortcut **Study** points at that exe, so after a rebuild the shortcut opens the new version.

- The folder is about 800 MB. About 400 MB is the Claude Code binary the Agent SDK ships with (`claude.exe`). It's kept bundled so the app doesn't depend on which version of Claude Code you have installed. The rest is mostly the Electron runtime.
- `claude.exe` and the SQLite native module are unpacked next to `app.asar` (`asarUnpack`), because Windows can't start an exe stored inside an archive. `src/main/ai.ts` points the SDK at the unpacked binary.
- The exe and `npm run dev` share the same data folder, so it doesn't matter which one you open.
- The icon's source is `build/icon.svg`, rendered to `build/icon.png`.

## Where data lives

Everything is in `%APPDATA%\study-app\`:
- `study.db`: SQLite database (sessions, subjects, files, cards, attempts, chats, settings).
- `files\`: copies of every file you add. The app never touches the originals.
- `tutor\card-<id>\viz\`: diagrams the tutor drew for each card.

Back up that folder to back up everything. To start fresh, close the app and delete it.

**Automatic backups and damage check.**
- **Daily backup:** on each start the app runs SQLite's `quick_check`. If the file is healthy, it writes the day's backup to `backups\study-YYYY-MM-DD.db` and keeps the newest 14. It also writes a backup before any schema update.
- **If damage is found:** the app changes nothing. It shows a message pointing to the backups and quits.
- **To restore:**
  1. Close the app.
  2. Rename `study.db` to `study-damaged.db`.
  3. Copy the newest backup next to it and rename that copy to `study.db`.
- **One instance:** only one copy of the app runs at a time. A second launch just focuses the open window, so two processes never share the database.

**1 Dec 2026 incident.** The `attempts` and `chat_messages` tables were found damaged, with an unknown cause. The data was rebuilt with `sqlite3 .recover`; the lost chat messages were restored from the tutor's Claude Code session files, and the attempts from the tutor's context. The damaged original is kept in `damaged-2026-12-01\`.

## How the AI connection works (and why)

**Primary engine: the Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`), called from the Electron main process (`src/main/ai.ts`). The SDK starts the Claude Code binary bundled with it, which uses the same login as your `claude` CLI. When it starts it reports `apiKeySource: "none"`, meaning it is on your subscription login and not on a key. To be safe, the app removes `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` from the environment it passes to Claude Code, so a stray key can never switch billing to the API.

The SDK was chosen over shelling out because it gives:
- structured JSON output against a schema (`outputFormat: json_schema`) for file extraction and answer checking;
- token streaming for the tutor chat;
- a per-tool permission callback, so the tutor can read your uploaded files and write only inside its own `viz` folder;
- session resume, so each card's tutor keeps its context.

**Fallback engine: `claude -p` headless** (`--output-format json`, `--json-schema`, `--resume`). In **Auto** mode it takes over when the SDK fails to start. You can also force it in **Settings**. It works the same way, except that tutor replies arrive in one piece instead of streaming.

**Skills.** Calls use `settingSources: ['user']`, so Claude Code loads your user settings, skills and plugins. Your `teach-me` and `visualize` skills are synced from claude.ai into `~/.claude/skills/synced/…/teach-me` and `…/visualize`, and Claude Code exposes them as `anthropic-skills:teach-me` and `anthropic-skills:visualize`. The tutor runs with only those two skills enabled and loads `teach-me` through the Skill tool at the start of a chat. The app reads the real skill names from Claude Code's init message, and **Settings** shows what it found.

Two adaptations in the tutor's system prompt, because both skills were written for another harness:
- `teach-me` mentions `quiz` / `ask_user_question` tools and a researcher subagent, which don't exist here. The tutor asks its questions in plain text (multiple choice as A–D lines) and scales the probe/plan phases down to a single card.
- `visualize` hands drawing off to `mermaid-maker` / `svg-maker` subagents, which don't exist here. The tutor follows the skill's judgment about *whether* and *what* to draw, then either writes a ```` ```mermaid ```` block (rendered by the app) or writes an SVG file into the card's `viz` folder and embeds it with `![[file.svg|500]]`. The app picks up new image files from that folder after each reply and shows them inline. The renderer is an SVG file instead of the skill's verified PNG: the tutor re-reads its SVG once to check it, but it does not look at a rendered image.

**Models.** By default Claude Code picks its own model. In **Settings** you can choose a model for reading files and checking answers, and a separate one for the tutor (e.g. `claude-sonnet-5-5` for faster processing).

**Session history.** One-shot calls (file extraction, answer checks) run with session persistence off, so they leave no transcripts. Tutor chats need resumable sessions, so Claude Code stores them under `~/.claude/projects/C--Users-<you>-AppData-Roaming-study-app-tutor-card-<id>/`. The app also keeps its own copy of each chat in `study.db`. If a Claude Code session can't be resumed, the app replays the stored history into a new session.

## Duplicate detection

Each added file goes through three steps (`processFile` in `src/main/service.ts`):

1. **Exact copy.** The file's SHA-256 hash is compared with every file processed before. A byte-identical file is flagged at once, with no AI call.
2. **Identification.** A short AI call reads only the first two pages and returns the title, plus, for BAC papers, the year, session (model, simulare, sesiunea specială, iunie-iulie, august, rezervă, test de antrenament), subject, profile and variant/test number. These are normalised into a key such as `bac|2024|simulare|matematica|mate-info|3`. A non-BAC document gets a key only if a title is printed on it, for example `doc|<title>`. A screenshot of a few loose exercises gets no key and is never flagged.
3. **Extraction.** If an earlier session already has a processed file with the same key, the file is marked as a duplicate and the long extraction is skipped. Otherwise it is turned into cards.

Screenshots of the same test pasted in the *same* session count as parts of one test, not as repeats. A test counts as "done" once a file of it was processed. **Study it again** processes it anyway, and the earlier date stays in the list.

Limits: detection relies on the title printed on the document. Two different tests with the same header and no variant number (rare) would look identical, and a photo cropped so the header is missing can't be matched.

## Data model (ready for later features)

The tables are in `src/main/db.ts` and versioned with `PRAGMA user_version`. Some columns and tables are already in place for planned features:
- **Flashcards / spaced review:** `review_state` (ease, interval, due date, lapses) and a `reviews` log keyed by card.
- **"Generate similar exercise":** `cards.origin` (`file` | `generated`) and `cards.parent_card_id`.
- **Exam planner:** `exams`, `exam_topics`, and `sessions.exam_id`.
- **Export to Obsidian:** `sessions.obsidian_path` and `cards.obsidian_path`. Card content is already Markdown + LaTeX, which Obsidian renders natively.
- `files.raw_ai_json` keeps the full AI extraction, so a file can be re-split later without another AI call.
- `files.doc_title`, `files.doc_key`, `files.sha256` and `files.duplicate_of` hold the document identity used for duplicate detection (schema v2).
- `cards.source_page` is the PDF page each card came from, used by the Source file view (schema v3).
- `cards.parts` (JSON list of sub-parts; `[]` = none, NULL = not split yet) and `attempts.part` (schema v4).
- `files.role` (`answer_key` for a barem), `cards.official_solution` and `cards.official_file_id` (schema v5).
- `cards.code_lang`, `starter_code`, `tests` (JSON), `input_file`, `user_code` for programming exercises (schema v6).

For testing without touching your real data, start the app with `STUDY_DATA_DIR` pointing at a copy of the data folder.

## Project layout

```
src/main/       Electron main: db.ts (SQLite), ai.ts (SDK + CLI engines), service.ts (file→cards, checking, tutor), index.ts (IPC, protocol)
src/preload/    the window.api bridge
src/shared/     types shared by both sides
src/renderer/   React UI: pages/ (Study, Sessions, Stats, Settings), components/ (cards, card detail + tutor, MathLive inputs, Markdown/KaTeX/mermaid renderer)
```

## Known limitations

- Processing takes about 30–60 s for a 5-exercise PDF with the default model, because the AI solves each exercise and writes worked steps. Title detection adds about 10 s before that. Two files are processed at a time.
- Scanned PDFs work only as far as Claude can read the page images. Very long PDFs are read in chunks of 20 pages.
- The final answer and steps come from the AI. They were correct in testing, but they can be wrong, so treat them like an answer key from a classmate.
- Diagrams are SVGs the tutor writes itself. They are not render-verified the way the `visualize` skill's makers verify their PNGs.
- The math keyboard opens whenever a math field has focus and can cover the bottom of the card view. It closes when you click outside the field.
- Each tutor reply starts a Claude Code process, so the first token takes a few seconds.
