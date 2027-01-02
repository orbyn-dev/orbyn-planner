import { MOVABLE_PAGES, type MovablePage } from "../../core/navigation";
import type { IconName } from "../primitives/icons";

interface StaticPage {
  label: string;
  icon: IconName;
}

type StaticPath = Exclude<MovablePage, "/assistant">;
export type NavItem = { path: "/assistant" } | (StaticPage & { path: StaticPath | "/lists" | "/settings" | "/notifications" | "/search" });

const pages: Record<StaticPath, StaticPage> = {
  "/today": { label: "Today", icon: "home" },
  "/tasks": { label: "Tasks", icon: "check" },
  "/calendar": { label: "Calendar", icon: "cal" },
  "/projects": { label: "Projects", icon: "folder" },
  "/progress": { label: "Progress", icon: "progress" },
};

export const PAGE_ITEMS = MOVABLE_PAGES.map((path) => path === "/assistant" ? { path } : { path, ...pages[path] });
