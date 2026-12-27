# Mac header, right-click menus and shortcuts: implementation brief

For the person or agent building [issue 261](https://github.com/orbyn-dev/orbyn-planner/issues/261). The pictures are in the draft pull request that adds this file. Nothing here is built yet. Delete this file in the last pull request, once `docs/architecture.md` describes the result.

## How to work

- Build one part per pull request, in order. Part 1 starts from this branch. Each later part starts from the one before it until that has merged.
- This branch is based on `ptolemy/planner-visual-scale` (pull request 249), which has the title-bar tabs. `main` does not have them yet.
- **Design first.** `AGENTS.md` requires a design in `orbyn-designs`. Add the mocks there before building, then cite the artifact version and frame ids.
- **Scope is the macOS desktop app.** Windows, browser and phone must look and behave as they do now.
- Read `docs/architecture.md`, "Shell and sidebar navigation" and "Settings, account and auth", and change those rules in the same commit as the code.
- Checks for every part: `cd web && npm run check && npm test && npm run build`.

## Where the code is

Paths are under `web/src/`.

| Area | Files | Note |
|---|---|---|
| Top row | `app/ShellBar.tsx`, `ui/product/TopBar.tsx`, `app/titlebar.ts` | Tabs, brand, search, bell and profile |
| Shell and key handling | `app/App.tsx` (`ShellShortcuts`) | `⌘K`, `⌘N` and `⌘,` are handled here today |
| Key helpers | `lib/shortcuts.ts` | `isAppShortcut` refuses Shift and Option today, so it must grow |
| Sidebar | `app/Sidebar.tsx`, `app/SidebarSections.tsx`, `ui/product/MonthGrid.tsx` | Lists, calendars, month days and Settings |
| Profile menu | `app/ProfileMenu.tsx` | Has the theme choices and Sign in or Account |
| Page views | `features/tasks/TasksPage.tsx`, `features/calendar/CalendarPage.tsx`, `features/projects/ProjectsPage.tsx` | Each view is local state, so a menu cannot set it yet. `state/calendarTarget.ts` shows the request pattern to copy |
| New task | `ui/product/UiProvider.tsx` (`openNewTask`) | Takes a project and section only; it needs a list and a date |
| Settings | `features/settings/SettingsPage.tsx` (`CATEGORIES`, `CATEGORY_ICON`) | Add Shortcuts after Planning |
| Saved choices | `lib/browserStorage.ts` | Per-device storage, as the sidebar uses |
| Menu keyboard use | `features/calendar/CalendarsMenu.tsx`, `features/tasks/CardMenu.tsx` | Existing arrow-key and focus behaviour to follow |
| Styles | `styles/app.css`, `styles/tokens.css` | Values must be tokens; `styles/*.test.ts` enforce it |

## Part 1: header and page buttons

Same items, same order, same 44px height.

- **Sidebar** runs to the top of the window, behind the window buttons. The header line starts at the sidebar's right edge. When the sidebar is collapsed, one band crosses the full width.
- **Tabs** become one compact switch: 24px tabs, 13px text, 14px icons. **Keep the icons.** With the sidebar open, the switch lines up with the page title.
- **Orbyn Planner** is 13px semibold with a 16px mark and 24px of space either side. Hide it below 1100px.
- **Tab names** stay visible down to the 900px minimum window.
- **Page titles** are 17px semibold in a 48px row, at the same height on every page.
- **One-choice buttons** (List/Board, Month/Week/Day/Agenda, Active/Done) use the same switch style as the tabs, with no black pill.
- **Filters, search, New event and New project** are 28px high with 6px corners. Filters gain a small down arrow.
- **New task** stays black.

Not mocked: the pages inside one project or one list. Apply the same title and button rules there.

<details><summary>CSS used in the mock (reference for values, not code to paste)</summary>

```css
/* Mock only: laid over the built app. */
.topbar{border-bottom:0;background:var(--main)}
.topbar::before{content:"";position:absolute;inset:0;background:var(--bg);border-bottom:1px solid var(--line);box-sizing:border-box}
.app:has(.side[data-pinned="true"]) .topbar::before{right:auto;width:calc(var(--side-w) + 1px);border-bottom:0;border-right:1px solid var(--line)}
.app:has(.side[data-pinned="true"]) .topbar::after{content:"";position:absolute;left:var(--side-w);right:0;bottom:0;height:1px;background:var(--line)}
.topbar .icon-btn,.shell-icon{width:28px;height:28px;border-radius:6px}
.topbar .icon-btn .ic,.shell-icon .ic{width:16px;height:16px}
.shell-tabs{gap:0;padding:2px;border-radius:7px;background:var(--raise);margin-left:12px}
.app:has(.side[data-pinned="true"]) .shell-tabs{margin-left:calc(var(--side-w) - 142px)}
.shell-tab,.shell-tab:not([aria-current]){height:24px;padding:0 9px;border-radius:5px;font-size:13px;color:var(--t2)}
.shell-tab{gap:5px!important}.shell-tab .ic{width:14px;height:14px;color:var(--t3)}.shell-tab[aria-current="page"] .ic{color:var(--t1)}
.shell-tab:not([aria-current]) .lbl{display:inline}
.shell-tab[aria-current="page"]{background:var(--main);color:var(--t1);box-shadow:0 0 0 .5px rgba(0,0,0,.06),0 1px 2px rgba(0,0,0,.14)}
:root:not([data-theme="light"]) .shell-tab[aria-current="page"]{background:rgba(255,255,255,.16);box-shadow:none}
.shell-brand{position:relative;z-index:1;padding:0 24px;gap:6px;font-size:13px}
.shell-brand svg{width:16px;height:16px}
.shell-profile{height:28px;font-size:13px;border-radius:6px;gap:6px}
.pm-av{width:20px;height:20px}
@media (max-width:1099px){.shell-brand{display:none}}
/* one page-title line, same height and size everywhere */
.sheet-main .ph.tasks-head,.sheet-main .ph.today-head,.cv-head{min-height:48px;box-sizing:border-box;align-items:center;padding-top:0;padding-bottom:0}
.tasks-content{padding-top:0!important}
.sheet-main .ph.tasks-head h1,.sheet-main .ph.today-head h1,.cv-head h1{font-size:17px;line-height:22px;font-weight:600;letter-spacing:-.01em}
.sheet-main .ph .sub,.cv-head .page-sub{font-size:13px;line-height:22px}
.sheet-main .ph.tasks-head .acts{align-self:center}
.sheet-main>.ph:has(h1),.sheet-main div:has(>h1):not(.st-main):not(.empty):not(.tasks-content){min-height:48px;box-sizing:border-box;align-items:center;padding-top:0;padding-bottom:0}
.sheet-main div:has(>h1)>h1{font-size:17px;line-height:22px;font-weight:600;letter-spacing:-.01em}
/* page buttons: one choice = Mac switch, menus and search = quiet 6px buttons */
.sheet-main .pills.view-pills{gap:0!important;padding:2px;border-radius:7px;background:var(--raise)}
.sheet-main .pills.view-pills .pill{height:24px!important;padding:0 10px!important;border-radius:5px;background:none;color:var(--t2);font-size:13px!important;font-weight:400!important}
.sheet-main .pills.view-pills .pill[aria-checked="true"]{background:var(--main)!important;color:var(--t1)!important;font-weight:500!important;box-shadow:0 0 0 .5px rgba(0,0,0,.06),0 1px 2px rgba(0,0,0,.14)}
:root:not([data-theme="light"]) .sheet-main .pills.view-pills .pill[aria-checked="true"]{background:rgba(255,255,255,.16)!important;box-shadow:none}
.sheet-main .pill.chip,.sheet-main .pill.filter-chip,.sheet-main .search-tasks,.pj-find,.topbar .ghost{height:28px!important;border-radius:6px!important;font-size:13px!important;font-weight:400!important}
.topbar .ghost{font-weight:500!important}
.sheet-main .pill.chip{padding:0 8px 0 10px!important;display:inline-flex;align-items:center;gap:5px}
.sheet-main .pill.chip::after{content:"";width:5px;height:5px;margin-top:-3px;border:solid var(--t3);border-width:0 1.3px 1.3px 0;transform:rotate(45deg)}
.pj-find input{font-size:13px}
.pj-find{width:136px!important;box-sizing:border-box}.pj-find input{min-width:0;flex:1}
```

The repo's styles must use tokens, so map these values to existing tokens or add new ones.

</details>

## Part 2: shortcuts and Settings

Keep one shared list of actions and keys. Menus, tooltips, key handling and Settings all read from it. `⌘N`, `⌘K` and `⌘,` already exist and keep working.

| Group | Action | Default |
|---|---|---|
| Create | New task | `⌘N` |
| Create | New event | `⇧⌘E` |
| Create | New project | `⇧⌘P` |
| Create | New list | `⇧⌘L` |
| Go to | Search | `⌘K` |
| Go to | Today | `⌘1` |
| Go to | Tasks | `⌘2` |
| Go to | Calendar | `⌘3` |
| Go to | Projects | `⌘4` |
| Go to | Inbox | `⌘5` |
| Go to | All lists | `⌘6` |
| Go to | Notifications | `⌘7` |
| Go to | Completed and deleted | `⇧⌘D` |
| Go to | Settings | `⌘,` |
| Go to | Back | `⌘[` |
| Go to | Forward | `⌘]` |
| View | Show or hide sidebar | `⌃⌘S` |
| View | Tasks as List | `⌃⌘1` |
| View | Tasks as Board | `⌃⌘2` |
| View | Calendar by Month | `⌃⌘3` |
| View | Calendar by Week | `⌃⌘4` |
| View | Calendar by Day | `⌃⌘5` |
| View | Calendar as Agenda | `⌃⌘6` |
| View | Active projects | `⌃⌘7` |
| View | Done projects | `⌃⌘8` |
| View | Go to today in Calendar | `⌘T` |
| View | Manage calendars | `⇧⌘M` |
| View | Mark all as read | `⇧⌘R` |
| On the selected list, calendar or day | Open | `↩` |
| On the selected list, calendar or day | New task here | `⌥⌘N` |
| On the selected list, calendar or day | New event here | `⌥⌘E` |
| On the selected list, calendar or day | Rename | `⌥⌘R` |
| On the selected list, calendar or day | Show or hide calendar | `Space` |
| On the selected list, calendar or day | Show only this calendar | `⌥⌘O` |

"On the selected…" shortcuts act on the focused sidebar item or day. They do nothing when no such item is focused. Return and Space must always activate a focused control, even if someone changes these rows.

**Settings › Shortcuts** is a new category after Planning, with a keyboard icon:

- Heading "Shortcuts", the line "Click a shortcut to change it." and a "Reset all" button.
- One card per group above. Each row has the action on the left and its keys, as a button, on the right.
- **Changing:** the button reads "Press keys…", with Remove and Cancel beside it. Escape cancels.
- **Already used in the planner:** "Calendar already uses ⌘3." with Cancel and "Use here instead", which leaves the other action without a shortcut.
- **Used by macOS:** "macOS uses ⌘Q to quit. Choose another shortcut." The change is not saved.
- **No shortcut:** a dashed "Add" button.
- **Changed from the default:** a "Reset" button beside the keys.

## Part 3: right-click menus

Use the planner's own menu style (existing popover colours, 26px rows, 13px text, 10px corners, grey highlight), not a native macOS menu, so menus follow Light, Dark and Dim.

| Right-click on | Items, in order (— is a divider, ▸ a submenu, “tick” = ticked when it is the current choice) |
|---|---|
| Today tab | Open Today `⌘1` · — · New task `⌘N` · New event `⇧⌘E` |
| Tasks tab | Open Tasks `⌘2` · — · New task `⌘N` · Search tasks `⌘K` · — · As List `⌃⌘1` (tick) · As Board `⌃⌘2` (tick) · — · Completed and deleted `⇧⌘D` |
| Calendar tab | Open Calendar `⌘3` · — · New event `⇧⌘E` · Go to today `⌘T` · — · Month `⌃⌘3` (tick) · Week `⌃⌘4` (tick) · Day `⌃⌘5` (tick) · Agenda `⌃⌘6` (tick) · — · Manage calendars `⇧⌘M` |
| Projects tab | Open Projects `⌘4` · — · New project `⇧⌘P` · — · Active `⌃⌘7` (tick) · Done `⌃⌘8` (tick) |
| Back arrow | The most recent pages, newest first. Example: Calendar `⌘[` · Work · Today |
| Bell | Open Notifications `⌘7` · — · Mark all as read `⇧⌘R` |
| Profile | Sign in · — · Theme ▸ · Settings `⌘,` |
| New task button | New task `⌘N` · New event `⇧⌘E` · New project `⇧⌘P` · New list `⇧⌘L` |
| A day in the month | Open Tue 29 Dec `↩` · — · New event on this day `⌥⌘E` · New task for this day `⌥⌘N` |
| Inbox | Open Inbox `⌘5` · — · New task in Inbox `⌥⌘N` · — · Completed and deleted `⇧⌘D` |
| One of your lists | Open Work `↩` · — · New task in Work `⌥⌘N` · — · Rename `⌥⌘R` · Colour ▸ · — · Completed and deleted `⇧⌘D` |
| All lists | Open All lists `⌘6` · — · New list `⇧⌘L` |
| One of your calendars | Shown `Space` (tick) · Show only this `⌥⌘O` · — · Rename `⌥⌘R` · Colour ▸ · — · Manage calendars `⇧⌘M` |
| Settings | Open Settings `⌘,` · — · Theme ▸ |

- Work, Inbox, Calendar and Tue 29 Dec are examples; use the real names and dates.
- The Forward arrow has the same menu, with `⌘]` on its first item.
- Colour lists the colours the app already offers, with a tick on the current one. Theme does the same with the existing theme choices.
- The profile menu shows Account instead of Sign in when signed in.
- Show the person's current shortcut, or nothing if it was removed.

**New behaviour needed:** a new task that starts with a list or a date, "Show only this" for calendars, and recent-page names for the arrows. Tab menus also need a way to open a page in a chosen view.

**Left out on purpose:** Delete list, because the app has no way to delete a list today.

## Done when

- [ ] Every item in the menu table has its menu, and every action does what it says.
- [ ] Menus open on right-click, Control-click and from the keyboard. Arrow keys move, Return chooses, Escape closes and focus returns to where it was.
- [ ] Menus and submenus stay inside the window, including at 900px wide.
- [ ] Changed shortcuts still work after a restart, and menus and tooltips show the new keys.
- [ ] No two actions can share a shortcut, and shortcuts reserved by macOS are refused.
- [ ] Shortcuts don't fire while someone is recording a new one or while a dialog is open, and they don't interfere with normal text editing.
- [ ] Header checked at 900, 1100 and 1280px, with the sidebar open and collapsed, in Light, Dark and Dim, with no overlaps.
- [ ] Checked in the packaged Mac app: window-button position, dragging the window by the header, and double-clicking it.
- [ ] Windows, browser and phone are unchanged.
- [ ] Tests cover the shared list, clash handling, saved changes and menu keyboard use. `docs/architecture.md` is updated in the same commits.

## Watch out for

- Tauri's drag script swallows mouse presses on the header's empty space, so an open menu or a rename may not close when someone clicks there. Test this in the packaged app.
- `⌘` shortcuts such as `⌘1` and `⌘T` belong to the browser on the web. Keep new shortcuts in the desktop app.
- The mock's clash check used a hand-made list of macOS shortcuts. Check the defaults again on a real Mac.

## Assumptions to confirm

- Orbyn-style menus were recommended and used in the mocks; the requester has not explicitly chosen them over native ones.
- Shortcut changes are saved per device, not synced.
