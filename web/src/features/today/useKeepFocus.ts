import { useCallback, useEffect, useLayoutEffect, useRef, type FocusEvent, type RefObject } from "react";
import { focusIsNowhere } from "../../lib/focus";
import { useUi } from "../../ui/product/UiProvider";
import { focusNowTarget } from "./FocusNow";

/**
 * Keeps the keyboard on Today while its tasks move between Focus now, the current task and the day.
 * - After completing a task here, it goes to the current task's row.
 * - When its control went away, or a task panel closed, and it is on nothing, it follows the task: to its row wherever that is
 *   now, or to the current task's row when it has none. The page does not scroll for this.
 * - Focus that is on anything, or that the person took away, is left alone.
 */
export function useKeepFocus(columns: RefObject<HTMLElement | null>, currentId: string | undefined) {
  const { taskId } = useUi();
  const completed = useRef(false);
  const held = useRef<{ control: Element; task: string | undefined } | null>(null);
  const opened = useRef<string | null>(null);

  const follow = useCallback((task: string | undefined) => {
    if (!focusIsNowhere()) return;
    const row = task && columns.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(task)}"] .what`);
    (row || focusNowTarget(columns.current))?.focus({ preventScroll: true });
  }, [columns]);

  // React sends no blur for a control it removes, so one that is still held without having focus was removed.
  useLayoutEffect(() => {
    const lost = held.current && held.current.control !== document.activeElement ? held.current : null;
    if (lost) held.current = null;
    if (completed.current) {
      completed.current = false;
      focusNowTarget(columns.current)?.focus();
    } else if (lost) follow(lost.task);
  });
  // The panel first gives focus back to what opened it, unless that has gone.
  useEffect(() => {
    if (!taskId && opened.current) follow(opened.current);
    opened.current = taskId;
  }, [taskId, follow]);

  return {
    markCompleted: () => { completed.current = true; },
    onFocus: ({ target }: FocusEvent) => {
      if (!target.closest(".focus-now, .today-card, .today-plan")) return;
      held.current = { control: target, task: target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId ?? currentId };
    },
    // The window losing focus also blurs, but leaves the control the active one.
    onBlur: ({ target }: FocusEvent) => { if (target !== document.activeElement) held.current = null; },
  };
}
