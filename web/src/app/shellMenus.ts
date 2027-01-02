import type { MovablePage } from "../core/navigation";
import { createContext, useContext, type KeyboardEventHandler, type MouseEventHandler } from "react";
import { dateOf, MONTHS, shortDay } from "../core/planner/dates";
import { LIST_COLOURS, type ListColour, type PlannerCalendar, type PlannerStore, type TaskList } from "../core/planner/types";
import type { ShortcutId } from "../core/shortcuts/actions";
import { ariaShortcut } from "../lib/shortcuts";
import { pageView } from "../state/pageViews";
import type { useRouter } from "../state/router";
import { setSettingsTarget } from "../state/settingsTarget";
import { getShortcuts, shortcutText } from "../state/shortcuts";
import type { ContextItem } from "../ui/primitives/ContextMenu";
import { chooseTheme, currentChoice, setDarkTheme, type ThemeChoice } from "../ui/theme";
import type { useUi } from "../ui/product/UiProvider";
import { pageName } from "./pageNames";
import type { ShellChromeSnapshot } from "./shellChrome";
import { calendarActions, dayActions, listActions } from "./sidebarActions";

export const THEMES: readonly [ThemeChoice, string][] = [["system", "System"], ["light", "Light"], ["dark", "Dark"], ["dim", "Dim"]];
export function pickTheme(next: ThemeChoice) {
  // System follows the dark theme picked last, as Settings does.
  if (next === "dark" || next === "dim") setDarkTheme(next);
  chooseTheme(next);
}

type Target = MovablePage | "back" | "forward" | "bell" | "new" | "lists" | "settings"
  | { profile: ShellChromeSnapshot } | { day: string } | { list: TaskList } | { calendar: PlannerCalendar };
type Handlers = { draggable?: false; onContextMenu?: MouseEventHandler<HTMLElement>; onKeyDown?: KeyboardEventHandler<HTMLElement> };
export const ShellMenuContext = createContext<(label: string, target: Target, selected?: KeyboardEventHandler<HTMLElement>) => Handlers>(() => ({}));
export const useShellMenu = () => useContext(ShellMenuContext);

type Run = () => void;
type Choice = Exclude<ContextItem, "-">;
const colours: Record<ListColour, string> = { c1: "Blue", c2: "Green", c3: "Purple", c4: "Orange" };

// planner-mac-shortcuts.html v1, mac-menu-tabs through mac-menu-dark.
export function menuItems(target: Target, action: (id: ShortcutId) => Run | undefined, store: PlannerStore,
  router: ReturnType<typeof useRouter>, ui: ReturnType<typeof useUi>, assistant?: string): ContextItem[] {
  const state = store.getState();
  const shortcuts = getShortcuts();
  const hint = (id: ShortcutId) => ({ shortcut: shortcutText(id, shortcuts), ariaKeys: ariaShortcut(shortcuts[id]) });
  const item = (label: string, id: ShortcutId, run = action(id)): Choice =>
    ({ label, ...hint(id), onSelect: run, disabled: !run });
  const view = (label: string, id: ShortcutId) => ({ ...item(label, id), checked: pageView() === id });
  const theme = () => ({
    label: "Theme",
    items: THEMES.map(([value, label]) => ({ label, checked: currentChoice() === value, onSelect: () => pickTheme(value) })),
  });
  const colour = (current: ListColour, change: (value: ListColour) => void) => ({
    label: "Colour", disabled: !state.ready,
    items: LIST_COLOURS.map((value) => ({ label: colours[value], swatch: value, checked: current === value, onSelect: () => change(value) })),
  });
  const selected = (label: string, id: ShortcutId, run?: Run) => item(label, id, state.ready ? run : undefined);
  const task = () => item("New task", "new-task");
  const event = () => item("New event", "new-event");
  const project = () => item("New project", "new-project");
  const list = () => item("New list", "new-list");
  const completed = () => item("Completed and deleted", "completed");
  const manage = () => item("Manage calendars", "manage-calendars");

  switch (target) {
    case "/today": return [item("Open Today", "today"), "-", task(), event()];
    case "/tasks": return [item("Open Tasks", "tasks"), "-", task(), item("Search tasks", "search"), "-",
      view("As List", "tasks-list"), view("As Board", "tasks-board"), "-", completed()];
    case "/calendar": return [item("Open Calendar", "calendar"), "-", event(), item("Go to today", "calendar-today"), "-",
      view("Month", "calendar-month"), view("Week", "calendar-week"), view("Day", "calendar-day"), view("Agenda", "calendar-agenda"), "-", manage()];
    case "/assistant": return [item("Open " + (assistant ?? "Assistant"), "assistant")];
    case "/progress": return [item("Open Progress", "progress")];
    case "/projects": return [item("Open Projects", "projects"), "-", project(), "-", view("Active", "projects-active"), view("Done", "projects-done")];
    case "back": case "forward": {
      const entries = target === "back" ? router.backEntries : router.forwardEntries;
      return entries.map(({ path, steps }, index) => ({
        label: pageName(path, state, assistant), ...(index === 0 && hint(target)), onSelect: () => router.go(steps),
      }));
    }
    case "bell": return [item("Open Notifications", "notifications"), "-", item("Mark all as read", "mark-all-read")];
    case "new": return [task(), event(), project(), list()];
    case "lists": return [item("Open All lists", "lists"), "-", list()];
    case "settings": return [item("Open Settings", "settings"), "-", theme()];
  }
  if ("profile" in target) {
    const { account, signIn } = target.profile;
    const openAccount = () => { setSettingsTarget("Account"); router.navigate("/settings"); };
    return [account ? { label: "Account", onSelect: openAccount } : { label: "Sign in", onSelect: signIn ?? undefined, disabled: !signIn },
      "-", theme(), item("Settings", "settings")];
  }
  if ("day" in target) {
    const d = dateOf(target.day);
    const actions = dayActions(target.day, ui, router.navigate);
    return [item(`Open ${shortDay(d)} ${MONTHS[d.getMonth()]!.slice(0, 3)}`, "selected-open", actions["selected-open"]), "-",
      selected("New event on this day", "selected-new-event", actions["selected-new-event"]),
      selected("New task for this day", "selected-new-task", actions["selected-new-task"])];
  }
  if ("list" in target) {
    const { list } = target;
    const actions = listActions(list, ui, router.navigate);
    const create = selected(`New task in ${list.name}`, "selected-new-task", actions["selected-new-task"]);
    if (list.isInbox) return [item("Open Inbox", "inbox"), "-", create, "-", completed()];
    return [item(`Open ${list.name}`, "selected-open", actions["selected-open"]), "-", create, "-",
      selected("Rename", "selected-rename", actions["selected-rename"]), colour(list.colour, (colour) => store.updateList(list.id, { colour })), "-", completed()];
  }
  const { calendar } = target;
  const actions = calendarActions(calendar, store, router.navigate);
  return [{ ...selected("Shown", "selected-toggle-calendar", actions["selected-toggle-calendar"]), checked: calendar.visible },
    selected("Show only this", "selected-only-calendar", actions["selected-only-calendar"]), "-",
    selected("Rename", "selected-rename", actions["selected-rename"]), colour(calendar.colour, (colour) => store.updateCalendar(calendar.id, { colour })), "-", manage()];
}
