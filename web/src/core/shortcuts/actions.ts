/** Every action with a shortcut in the Mac app. Settings, menus, hints and key handling all read this one list. */
export type ShortcutGroup = "create" | "go" | "view" | "selected";

export const SHORTCUT_GROUPS: readonly { id: ShortcutGroup; label: string }[] = [
  { id: "create", label: "Create" },
  { id: "go", label: "Go to" },
  { id: "view", label: "View" },
  { id: "selected", label: "On the selected list, calendar or day" },
];

/** A binding is its modifiers in the order ctrl, alt, shift, meta, then the key: "shift+meta+e", "meta+,", "enter". */
export const SHORTCUT_ACTIONS = [
  { id: "new-task", group: "create", label: "New task", binding: "meta+n" },
  { id: "new-event", group: "create", label: "New event", binding: "shift+meta+e" },
  { id: "new-project", group: "create", label: "New project", binding: "shift+meta+p" },
  { id: "new-list", group: "create", label: "New list", binding: "shift+meta+l" },
  { id: "search", group: "go", label: "Search", binding: "meta+k" },
  { id: "today", group: "go", label: "Today", binding: "meta+1" },
  { id: "tasks", group: "go", label: "Tasks", binding: "meta+2" },
  { id: "calendar", group: "go", label: "Calendar", binding: "meta+3" },
  { id: "projects", group: "go", label: "Projects", binding: "meta+4" },
  { id: "inbox", group: "go", label: "Inbox", binding: "meta+5" },
  { id: "lists", group: "go", label: "All lists", binding: "meta+6" },
  { id: "notifications", group: "go", label: "Notifications", binding: "meta+7" },
  { id: "assistant", group: "go", label: "Assistant", binding: "meta+8" },
  { id: "progress", group: "go", label: "Progress", binding: "meta+9" },
  { id: "completed", group: "go", label: "Completed and deleted", binding: "shift+meta+d" },
  { id: "settings", group: "go", label: "Settings", binding: "meta+," },
  { id: "back", group: "go", label: "Back", binding: "meta+[" },
  { id: "forward", group: "go", label: "Forward", binding: "meta+]" },
  { id: "toggle-sidebar", group: "view", label: "Show or hide sidebar", binding: "ctrl+meta+s" },
  { id: "tasks-list", group: "view", label: "Tasks as List", binding: "ctrl+meta+1" },
  { id: "tasks-board", group: "view", label: "Tasks as Board", binding: "ctrl+meta+2" },
  { id: "calendar-month", group: "view", label: "Calendar by Month", binding: "ctrl+meta+3" },
  { id: "calendar-week", group: "view", label: "Calendar by Week", binding: "ctrl+meta+4" },
  { id: "calendar-day", group: "view", label: "Calendar by Day", binding: "ctrl+meta+5" },
  { id: "calendar-agenda", group: "view", label: "Calendar as Agenda", binding: "ctrl+meta+6" },
  { id: "projects-active", group: "view", label: "Active projects", binding: "ctrl+meta+7" },
  { id: "projects-done", group: "view", label: "Done projects", binding: "ctrl+meta+8" },
  { id: "calendar-today", group: "view", label: "Go to today in Calendar", binding: "meta+t" },
  { id: "manage-calendars", group: "view", label: "Manage calendars", binding: "shift+meta+m" },
  { id: "mark-all-read", group: "view", label: "Mark all as read", binding: "shift+meta+r" },
  { id: "selected-open", group: "selected", label: "Open", binding: "enter" },
  { id: "selected-new-task", group: "selected", label: "New task here", binding: "alt+meta+n" },
  { id: "selected-new-event", group: "selected", label: "New event here", binding: "alt+meta+e" },
  { id: "selected-rename", group: "selected", label: "Rename", binding: "alt+meta+r" },
  { id: "selected-toggle-calendar", group: "selected", label: "Show or hide calendar", binding: "space" },
  { id: "selected-only-calendar", group: "selected", label: "Show only this calendar", binding: "alt+meta+o" },
] as const satisfies readonly { id: string; group: ShortcutGroup; label: string; binding: string }[];

export type ShortcutId = (typeof SHORTCUT_ACTIONS)[number]["id"];
export type ShortcutMap = Readonly<Record<ShortcutId, string | null>>;

export const DEFAULT_SHORTCUTS = Object.fromEntries(SHORTCUT_ACTIONS.map((a) => [a.id, a.binding])) as ShortcutMap;
