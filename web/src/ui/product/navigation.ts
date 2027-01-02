import { MOVABLE_PAGES, type MovablePage } from "../../core/navigation";
import type { IconName } from "../primitives/icons";

export interface NavItem {
  path: string;
  label: string;
  icon: IconName;
}

const pages: Record<MovablePage, Omit<NavItem, "path">> = {
  "/today": { label: "Today", icon: "home" },
  "/assistant": { label: "Assistant", icon: "chat" },
  "/tasks": { label: "Tasks", icon: "check" },
  "/calendar": { label: "Calendar", icon: "cal" },
  "/projects": { label: "Projects", icon: "folder" },
  "/progress": { label: "Progress", icon: "progress" },
};

export const PAGE_ITEMS = MOVABLE_PAGES.map((path) => ({ path, ...pages[path] }));
