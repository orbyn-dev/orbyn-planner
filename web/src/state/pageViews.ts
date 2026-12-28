import { useLayoutEffect } from "react";
import type { ShortcutId } from "../core/shortcuts/actions";
import { hasMacShortcuts } from "./shortcuts";

type View = Extract<ShortcutId, `tasks-${string}` | `projects-${string}` | `calendar-${string}`>;
let current: View | null = null;

// Menus read this on opening, including changes made with the page's own controls.
export const pageView = () => current;

export function usePageView(view: View) {
  useLayoutEffect(() => {
    if (!hasMacShortcuts()) return;
    current = view;
    return () => { if (current === view) current = null; };
  }, [view]);
}
