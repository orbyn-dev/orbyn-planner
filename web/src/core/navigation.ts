export const MOVABLE_PAGES = ["/today", "/assistant", "/tasks", "/calendar", "/projects", "/progress"] as const;
export type MovablePage = (typeof MOVABLE_PAGES)[number];
export const DEFAULT_SIDEBAR_PAGES: readonly MovablePage[] = ["/assistant", "/projects"];
