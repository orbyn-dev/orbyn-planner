import { PAGE_ITEMS, type NavItem } from "../ui/product/navigation";
import type { MovablePage } from "../core/navigation";

export const SETTINGS: NavItem = { path: "/settings", label: "Settings", icon: "gear" };

const page = (path: MovablePage) => PAGE_ITEMS.find((item) => item.path === path)!;

export const LISTS: NavItem = { path: "/lists", label: "Lists", icon: "list" };
const NOTIFICATIONS: NavItem = { path: "/notifications", label: "Notifications", icon: "bell" };

/**
 * Reached from the round button at the right of the phone's Today header (Planner Designs p-phone-menu), which has no More tab to
 * hold them. Booking is drawn too, and is added when Booking is built.
 */
export const PHONE_MENU: readonly NavItem[] = [NOTIFICATIONS, page("/assistant"), page("/projects"), page("/progress"), SETTINGS];

/** The phone tab bar: four daily pages and search. */
export const TABS: readonly NavItem[] = [
  page("/today"), page("/tasks"), page("/calendar"), LISTS,
  { path: "/search", label: "Search", icon: "search" },
];
