# Match kit

Renders one planner screen and the design frame it should match from [orbyn-designs](https://github.com/orbyn-dev/orbyn-designs), side by side, on a seeded planner at a pinned time. For development only.

## Run it

```bash
cd web
export ORBYN_DESIGNS_DIR=<your orbyn-designs clone>   # read with git show origin/main; run git fetch there first. Never checked out
export ORBYN_PLAYWRIGHT=<folder whose node_modules has playwright>   # optional: web/node_modules is tried first
export ORBYN_CHROME=<chrome binary>                    # optional: the newest ~/Library/Caches/ms-playwright chromium is found
node scripts/match.mjs <frame-id> [--theme light|dark|dim|all] [--out <folder>] [--pr <name>]
```

Nothing is downloaded. Output goes to `.match/<pr or branch>/` (ignored by Git, never commit images):
`<frame>-<theme>-side.png` (ours left, design right), the two halves, and `<frame>-<theme>-text.txt` (copy only one side has).
`ORBYN_DESIGN_FILE` points at a saved copy of the old Planner Designs page instead. `ORBYN_NATIVE_DESIGN_FILE` points at `artifacts/planner-native-feel.html` for the `nf-*` native-feel frames; without it they are read from `origin/main` in `ORBYN_DESIGNS_DIR`.

The planner is signed in to a pretend account ("Sam Arden", three devices, synced) on an in-page mock engine, because the frames draw one; a frame can set `"account": false` for the planner of this device alone. The account, its engine and its socket live in the page and never touch a real account, an engine or the network (`web/tools/match/account.ts`, `noSocket.ts`).

What is pinned: Sat 7 Nov 2026 08:30, time zone UTC, locale `en-GB`, reduced motion, one pixel per CSS pixel. Ours runs on an in-memory planner (no account), in the dev server only.
Ours is 1160x700 (desktop) or 390x730 (phone). The design is cropped to the same: the old gallery's window title row is hidden, while the native-feel top row is part of the design; the phone's status bar is left out in both.

## Add a frame

1. Add the data the frame is drawn with as a scenario in `web/tools/match/fixture.ts` (and its name to `SCENARIOS`).
2. Add the frame to `web/tools/match/frames.json`: `design` (section id), optional `designPage: "native"` for the focused native-feel gallery, `app` (which phone, when a section has several), `kind` (`desktop` or `phone`), `route`, `scenario`, and `steps` to click first (`{ "role": "radio", "name": "Day" }`). Use `id@n` as the key for the n-th frame of a section. A frame can also set `loading: true` (the store reports not ready), `task: "<task title>"` or `"missing"` (open the task panel at first paint; a title the scenario does not seed gives the panel error), `persist: "fail"` (storage cannot be opened, for the Today persistence error), `offline: true`, `health`, `account`, and `feedHost` / `feed` for a subscribed calendar feed (`feed: "empty"` answers a healthy empty feed; otherwise the host answers 404). Steps understand `role`/`name`, `click`, `fill`, `select`, `eval`, `press`, `focus`, `time`, `type` and `wait`; `eval` is how a frame types a value no selector can reach (for example picking a list by its visible name).
3. Run it for all three themes and look at each image.

## A frame's own window

A frame can set `"window": { "width": 902, "height": 800, "side": 420 }`: ours is drawn in a window of that size with the sidebar at `side` px (180 to 420), and the design is cropped to the same size. The narrow-content frames use it (a 900 px window with the sidebar at 300 or 420 px leaves 600 or 480 px of page).

## Native-feel pass 619 frames

`nf-tasks-list`, `nf-tasks-board`, `nf-tasks-view-options`, the nine `nf-task-panel*` frames, `nf-new-task`, `nf-new-task-due` and the eight `nf-today-*` state frames map to `designPage: "native"`. The task-panel frames use the Tasks sample through `task-panel-tasks` (and its `-tags` and `-progress` variants), which opens the panel at first paint with `task`; `nf-task-panel-loading` and `nf-task-panel-error` use the `tasks` scenario with `loading` or `task: "missing"`. `nf-today-error` uses `persist: "fail"`; `nf-today-offline` edits a task while offline and opens the waiting popover; `nf-today-sync-failed` refuses the zone list through the pretend engine and triggers a sync. `nf-new-task` fills Title, Due and List and opens the due calendar for the `-due` frame.

Known differences, all in frame sample state rather than app structure:

- **Unread count.** The frames draw `4` beside Notifications; the fixture has no reminder due at the pinned 08:30, so ours shows none.
- **Offline times.** `nf-today-offline` draws `Edited 09:41` and `Last synced 09:38`; the pinned fixture edits at 08:30 and its pretend account last synced at the pinned time, so ours reads `08:30` / `10:00`.
- **Overnight week row.** `nf-today-overnight` draws Sun 8 as one all-day tiling and counts the night shift's second day; the fixture's `today-overnight` keeps Birthday candles on Sun 8 plus the second night, so ours says `1 task · 1 event`.
- **Loading frames.** Before the store is ready sync has not started and no page data exists, so ours draws `On this device`, no `4 due` and no unread count; the frames draw `Synced · 3 devices`, `4 due` and `4` from the settled planner.
- **Board more button.** `nf-tasks-board` draws the `…` on Launch brief as the hover/focus state; ours shows it on hover, focus or when its menu is open.

Everything else in these frames was compared in Light, Dark and Dim with `node scripts/match.mjs <ids> --theme all`.

## Native-feel pass 620 Calendar frames

The fifteen `nf-cal-*` / `nf-phone-calendar*` frames map to `designPage: "native"`: Week, Day, Month, Agenda, All-day, Calendars, Event panel, Sync error, Loading, Agenda empty, New event, New event When, and the three phone frames. New fixture scenarios: `week-calendars` (week plus hidden Home and healthy School holidays), `calendar-empty` (no events; four due tasks keep the shell counts), `today-event-panel` (today-event plus two people, a note and Monday's Standup), `phone-calendar` (full today titles), `phone-calendar-wed` (Tue 3 dot, Wed 4 three events). `nf-cal-calendars` and `nf-cal-sync-error` answer the feed host locally; `nf-phone-calendar-month` picks Wed 4 before opening the month sheet.

Known differences, in accepted crops or frame samples:

- **Grid crop.** The shipped grid opens at now − 2 h (07:30 at 09:30) while the frames draw 07:00 first; the 52 px hour, 24-hour scroll and now line are unchanged. `nf-cal-sync-error` still opens at 07:00 because the banner shortens the grid.
- **Sidebar counts.** The Week frames draw `4 due` in the nav while their week sample has three due cards; the fixture's `week` gives `3 due` (the sample's own counts disagree). Unread `4` is the same sample gap as Pass 619.
- **Loading frames.** As in Pass 619, before the store is ready sync has not started and there are no counts: ours draws `On this device` and no due/unread badges where the frame draws `Synced · 3 devices`, `4 due` and `4`.
- **Short blocks.** Events under an hour now read their title alone (as the frame's Launch stand-up does), but 30-minute blocks keep the shipped 40 px minimum height instead of the frame's 24 px.
- **All-day chips.** A single-day all-day chip keeps the shipped ellipsis inside its column rather than overflowing (accepted flag 5); the frame's `Maya’s birthday` is not clipped at its column width.
- **New event position.** The shipped dialog is centred over the whole app with the whole-app scrim (and the brief note says whole-app), while the frame's markup places the scrim inside the sheet and centres the dialog there; ours keeps the shipped position.
- **Phone tab bar.** The tab bar is the shell's shared `.tabbar`; label weight, icon and vertical placement are close but not identical to the frame's `.p-tabbar` (shared with the accepted phone Lists/Today frames).
- **Phone month sheet.** The sheet is the portal `.month-sheet`, outside `.app`, so its text is not in the layout diff; visually it matches the six-week grid, selected pill and Today/Done actions, with a few pixels' difference in height.

Everything else in these frames was compared in Light, Dark and Dim with `node scripts/match.mjs <ids> --theme all`.

## Matched

A frame is matched when layout, copy, sizes and colours agree in light, dark and Dim and someone looked at all three images. Otherwise it is partial, and each remaining difference is listed with `file:line`.
Differences that come only from the frame's own sample data (a count that doesn't add up in the design) are noted as such, not as app differences.

## Development only

The fixture, the demo page and the runner never reach a production or staging build, and never touch an account or an engine.

- They live in `web/tools/` and `web/scripts/`, outside `src/`; the Docker build context skips `tools/`.
- The runner answers the planner's `/health` check itself and fails the run if any other request leaves the dev server.
- `web/tools/match/guard.test.ts` (part of `npm test`, so the Web job) builds the production and staging bundles and fails if the fixture's code, its marker, its sample strings or the demo page appear, or if anything in `src/` imports `tools/`, or if the kit imports engine, sync or sign-in code or calls a network API. `fixture.test.tsx` runs every scenario with the network stubbed and fails on any call.

## Two desktop widths

Every desktop frame is drawn at 1160 px. `node scripts/match.mjs <frame> --wide` also draws it at 1440 px and compares the two: the same visible parts, each with the same display, alignment, list style, type and colour (sizes and positions are left out). A rule that only applies at some widths, such as an unclosed `@media` block, shows up as a difference and the run exits 1. A difference the screen is meant to have (Calendars icon-only at 1240 px and below) is listed with its reason in `web/tools/match/responsive.json`. `<frame>-<theme>-structure.txt` lists what differed.

`src/styles/cssBalance.test.ts` runs in CI's Web job (`npm test`) and fails on an unbalanced brace in `app.css` or `tokens.css`, naming the file and the line of the block that is never closed.

## UI preview on pull requests

A pull request that changes `web/` names the frames it built in its description: `Frames built: p-today, p-today-empty @ v47` (match kit frame ids, then the design version; `Frames built: none` when it draws nothing). The workflow `.github/workflows/ui-preview.yml` draws those frames with `node scripts/match.mjs <ids> --ours-only --theme all` (the seeded, dev-only planner: fake data, no account, no design page read) and posts one sticky comment: Light first, Dark and Dim folded, at most 12 frames, with a link to the run, which keeps every image. Screenshots live on the `pr-previews` branch, one folder per pull request, linked with `?raw=true` and removed when the pull request closes (`ui-preview-cleanup.yml`).

- It shows our screens only (`--ours-only`) and does not fetch or publish frames from [orbyn-designs](https://github.com/orbyn-dev/orbyn-designs).
- Same-repository pull requests only; a fork's pull request is skipped.
- It is informational, not a required check. No line gets a comment asking for one; a render that fails says so in the comment.
- Locally: `node tools/pr-preview/render.mjs --body <file> --out <dir>`.