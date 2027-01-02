import { useNow } from "../../state/clock";
import { useUi } from "../../ui/product/UiProvider";
import { dateKey, formatDue } from "../../core/planner/dates";
import { nextUpcoming } from "../../core/planner/taskRepeat";
import { useStore } from "../../state/store";
import type { Task } from "../../core/planner/types";

/** How long the "Marked done" toast, with its Undo, stays. */
export const MARKED_DONE_TOAST_MS = 5_000;

/**
 * Completes or reopens a task. Completing a repeating task moves it to its next date, so it says so
 * with an Undo; the last one of a series just finishes it.
 */
export function useComplete() {
  const store = useStore();
  const ui = useUi();
  const now = useNow();
  return (task: Task, done: boolean) => {
    if (!done) return store.setDone(task.id, false);
    if (!task.repeat) {
      // Check-off stays in place (the designer's answer): a toast "Marked done" with Undo, for five seconds.
      store.setDone(task.id, true);
      ui.showToast("Marked done.", () => store.setDone(task.id, false), { focusRowOnUndo: task.id, ms: MARKED_DONE_TOAST_MS });
      return;
    }
    // The next occurrence starts as To do, so a status that was set comes back with the date.
    const before = { due: task.due, completions: task.completions ?? [], checklist: task.checklist, ...(task.status ? { status: task.status } : {}) };
    store.setDone(task.id, true);
    const after = store.getState().tasks.find((t) => t.id === task.id);
    if (!after) return;
    // Finishing a long-overdue one lands on another past date; offer to jump to the next that is still ahead.
    const today = dateKey(now);
    const ahead = !after.done && after.due && after.due.slice(0, 10) < today ? nextUpcoming(after, today) : null;
    const undo = () => {
      if (after.done) store.setDone(task.id, false);
      store.updateTask(task.id, before);
    };
    ui.showToast(
      after.done ? "Done. That was the last one." : `Done. Next: ${formatDue(after.due!, now)}`,
      undo,
      { focusRowOnUndo: task.id, secondary: ahead ? { label: "Skip to next upcoming", run: () => store.updateTask(task.id, { due: ahead }) } : undefined },
    );
  };
}
