import { useCallback, useRef } from "react";
import { formatDue, formatTime, isDueToday, isOverdue, parseDue } from "../../core/planner/dates";
import type { Task } from "../../core/planner/types";
import { useSlow } from "../../lib/useSlow";
import { useMinute } from "../../state/clock";
import { Icon } from "../../ui/primitives/Icon";
import { useUi } from "../../ui/product/UiProvider";
import { daysLate, type FocusItem } from "./focus";
import { useAddTask } from "./useAddTask";

/** Where the keyboard goes when what it was on is gone: the current task's row, or the heading when there is none. */
export const focusNowTarget = (root: ParentNode | null) =>
  root?.querySelector<HTMLElement>(".fn-row button[aria-current]") ?? root?.querySelector<HTMLElement>(".fn-title");

/** "1 day late", "17:00", "Today" or "Mon 9". The reason already says Due today, so that row adds only a time. */
function when({ task, reason }: FocusItem, now: Date): string {
  if (!task.due) return "";
  const days = daysLate(task.due, now);
  if (days > 0) return `${days} ${days === 1 ? "day" : "days"} late`;
  const { date, hasTime } = parseDue(task.due);
  if (!isDueToday(task.due, now)) return formatDue(task.due, now);
  return hasTime ? formatTime(date) : reason === "due_today" ? "" : "Today";
}

/** What to work on first (tf-today, tf-focus-states, tf-loading). `items` is null until every task is loaded. */
export function FocusNow({ items, current, complete, unsynced }: {
  items: FocusItem[] | null;
  current: Task | undefined;
  complete: (task: Task) => void;
  unsynced: ReadonlySet<string>;
}) {
  const { selectToday } = useUi();
  const now = useMinute();
  const slow = useSlow(items === null);
  const root = useRef<HTMLElement>(null);
  const addTask = useAddTask(useCallback(() => focusNowTarget(root.current), []));
  return (
    <section ref={root} className="blk focus-now" aria-label="Focus now" aria-busy={items === null || undefined}>
      <div className="bh"><b role="heading" aria-level={2} className="fn-title" tabIndex={-1}>Focus now</b></div>
      {items === null ? (
        <div aria-hidden="true">
          {["46%", "38%", "52%"].map((width) => (
            <div className="fn-row" key={width}>{slow && <><span className="skel fn-box" /><span className="skel" style={{ width, height: "var(--sp-10)" }} /></>}</div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="fn-empty">
          <span>Nothing to focus on</span>
          <button type="button" className="ghost sm" onClick={() => addTask()}><Icon name="plus" small />Add a task</button>
        </div>
      ) : (
        <ul aria-label="Focus now">
          {items.map((item) => {
            const { task } = item;
            const selected = task === current;
            return (
              <li className={selected ? "fn-row on" : "fn-row"} key={task.id} data-row-id={task.id}>
                <label><input type="checkbox" className="check" aria-label={`Complete ${task.title}`} checked={false} onChange={() => complete(task)} /></label>
                <button type="button" className="what link-btn" aria-current={selected || undefined} onClick={() => selectToday(task.id)}>
                  <span>{task.title}</span>{" "}
                  <small className={item.reason === "late_project" || item.reason === "late" ? "amber" : undefined}>{item.label}</small>
                </button>
                <span className={task.due && isOverdue(task.due, now) ? "meta amber" : "meta"}>
                  {[when(item, now), unsynced.has(task.id) && "not synced yet"].filter(Boolean).join(" · ")}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
