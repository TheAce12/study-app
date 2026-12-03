# Parked: Phase 4 (not in the app)

Written on 2026-12-03, then set aside at the user's request ("not needed right now"). Not compiled (outside `src`),
not tested, not in Study.exe.

| File | Feature |
|---|---|
| `main/focus.ts` | Focus mode: warns (notification) when a distracting app/site is in front while the timer runs |
| `main/reminders.ts` | Daily goal (default 90 min) reminder notification at a set time |
| `main/reports.ts` | Weekly report (numbers + AI text), built every Monday for the week before |
| `main/search.ts` | Global search across cards, attempts, tutor chats, notes, mistakes (accent-insensitive) |
| `main/backup.ts`, `main/zip.ts` | Scheduled zip backups to a chosen folder, keep N, restore |
| `renderer/SearchPalette.tsx` | Ctrl+K search palette |
| `renderer/ReportsPage.tsx` | Reports page |

To bring it back: move the files into `src/main` / `src/renderer/src/...`, add a DB migration for `focus_events` and
`weekly_reports` (see `reports.ts` / `focus.ts`), and wire the IPC handlers, settings sections, the Stats goal tile and the
App routes again.
