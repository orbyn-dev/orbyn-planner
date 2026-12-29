import type { IconName } from "../ui/primitives/icons";

export interface NavItem {
  path: string;
  label: string;
  icon: IconName;
}

export const NAV: readonly NavItem[] = [
  { path: "/today", label: "Today", icon: "home" },
  { path: "/assistant", label: "Assistant", icon: "chat" },
  { path: "/tasks", label: "Tasks", icon: "check" },
  { path: "/calendar", label: "Calendar", icon: "cal" },
  { path: "/lists", label: "Lists", icon: "list" },
  { path: "/projects", label: "Projects", icon: "folder" },
  { path: "/progress", label: "Progress", icon: "progress" },
  { path: "/notifications", label: "Notifications", icon: "bell" },
];

export const SETTINGS: NavItem = { path: "/settings", label: "Settings", icon: "gear" };

const page = (path: string) => NAV.find((item) => item.path === path)!;

export const LISTS: NavItem = page("/lists");

/** The title bar tabs. Lists live in the sidebar, and Notifications is the bell. */
export const TITLE_TABS: readonly NavItem[] = [page("/today"), page("/assistant"), page("/tasks"), page("/calendar"), page("/projects"), page("/progress")];

/**
 * Reached from the round button at the right of the phone's Today header (Planner Designs p-phone-menu), which has no More tab to
 * hold them. Booking is drawn too, and is added when Booking is built.
 */
export const PHONE_MENU: readonly NavItem[] = [page("/notifications"), page("/assistant"), page("/projects"), page("/progress"), SETTINGS];

/** The phone tab bar: four daily pages and search. */
export const TABS: readonly NavItem[] = [
  page("/today"), page("/tasks"), page("/calendar"), LISTS,
  { path: "/search", label: "Search", icon: "search" },
];
