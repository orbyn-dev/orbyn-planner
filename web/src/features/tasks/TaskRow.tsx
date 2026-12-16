import { memo } from "react";
import { useNow } from "../../state/clock";
import { useContentFlags } from "../../lib/contentWidth";
import { Highlighted } from "./FiltersSheet";
import { useUi } from "../../ui/product/UiProvider";
import { formatTime, parseDue } from "../../core/planner/dates";
import { usePlannerSelector } from "../../state/store";
import { shownTags, TagChip, tagLabels } from "./TagChips";
import { Swatch } from "../../ui/product/Swatch";
import { statusOf } from "../../core/planner/taskStatus";
import type { Task } from "../../core/planner/types";
import { dueText, needsAction } from "./selectors";
import { useComplete } from "./useComplete";
import { canCompleteTask } from "../../core/planner/coverage";

export function useTaskActions(task: Task) {
  const ui = useUi();
  const complete = useComplete();
  return {
    toggle: (done: boolean) => complete(task, done),
    open: () => ui.openTask(task.id),
  };
}

export function Check({ task }: { task: Task }) {
  const { toggle } = useTaskActions(task);
  const editable = usePlannerSelector((state) => canCompleteTask(state, task));
  return (
    <input
      type="checkbox"
      className="check"
      checked={task.done}
      disabled={!editable}
      aria-label={`Complete ${task.title}`}
      onChange={(event) => toggle(event.target.checked)}
    />
  );
}

const TASKS_COLS = "var(--sp-22) minmax(0,1fr) var(--sp-120) var(--sp-110) var(--sp-70)";
const LIST_COLS = "var(--sp-16) minmax(0,1fr) auto";
const COMPACT_COLS = "var(--sp-22) minmax(0,1fr) var(--sp-84)";
const priorityLabel = (t: Task) => (t.priority === "none" ? "" : t.priority[0]!.toUpperCase() + t.priority.slice(1));

/** One aligned table row: Tasks (list, due, priority), a list's own tasks, or Completed. */
export const TaskRow = memo(function TaskRow({ task, layout = "tasks", extra, unsynced = false, query = "", active = false }: { task: Task; /** The words typed in the narrow search: picked out in the title. */ query?: string; layout?: "tasks" | "list" | "completed" | "compact"; extra?: string; /** The change to it has not left this device yet (offline). */ unsynced?: boolean; /** The task panel is open on this task (compact Tasks layout). */ active?: boolean }) {
  const lists = usePlannerSelector((state) => state.lists);
  const tags = usePlannerSelector((state) => state.tags);
  const { table } = useContentFlags();
  const { open } = useTaskActions(task);
  const now = useNow();
  const chips = shownTags(task, tags);
  const labels = tagLabels(tags);
  const list = lists.find((l) => l.id === task.listId);
  const due = (
    <span className={needsAction(task, now) ? "due amber" : "due"}>{task.done && layout === "list" ? "Done" : dueText(task, now, { tomorrowByDay: layout === "list" })}</span>
  );
  const tag = list && (
    <span className="tag">
      <Swatch colour={list.colour} />
      {list.name}
    </span>
  );
  const columns = layout === "tasks" ? TASKS_COLS : layout === "list" ? LIST_COLS : layout === "compact" ? COMPACT_COLS : "var(--sp-22) minmax(0,1fr) var(--sp-140) var(--sp-120)";

  return (
    <li className={`tr ${layout}${layout === "completed" ? " cp-row" : ""}${task.done ? " done" : ""}${active ? " active" : ""}`} data-row-id={task.id} style={{ gridTemplateColumns: columns }} data-done={task.done}>
      <span><Check task={task} /></span>
      <span className="tcell">
        <span className="ttwrap">
          <button type="button" className="tt link-btn" onClick={open}>{query === "" ? task.title : <Highlighted text={task.title} query={query} />}</button>
          {!table && !task.done && statusOf(task) === "blocked" && <span className="t3 status-word"> · Blocked</span>}
          {chips.length > 0 && <span className="tagchips">{chips.map((t) => <TagChip key={t.id} tag={t} label={labels.get(t.id)} />)}</span>}
        </span>
        {table && layout === "tasks" && list && (
          <span className="lst">
            <Swatch colour={list.colour} />
            {list.name}
            {!task.done && statusOf(task) === "blocked" && " · Blocked"}
          </span>
        )}
        {layout === "compact" && list && (
          <span className="listline">
            <Swatch colour={list.colour} />
            {list.name}
            {!task.done && statusOf(task) === "blocked" && " · Blocked"}
          </span>
        )}
      </span>
      {layout === "tasks" && (
        <>
          <span>{tag}</span>
          <span>{due}</span>
          <span className="pri">{priorityLabel(task)}</span>
        </>
      )}
      {layout === "list" && <span>{unsynced ? <span className="due unsynced">Not synced yet</span> : due}</span>}
      {layout === "compact" && <span>{due}</span>}
      {layout === "completed" && (
        <>
          <span>{tag}</span>
          <span>{extra}</span>
        </>
      )}
    </li>
  );
});

/** A Today row: time, check, title, and what matters about it. */
export const TodayRow = memo(function TodayRow({ task, late, compact = false, quietLate = false, unsynced = false, at }: { task: Task; late?: number; compact?: boolean; /** The change to it has not left this device yet. */ unsynced?: boolean; /** On a phone an overdue row has no meta. */ quietLate?: boolean; /** Logical position, independent of the mounted viewport. */ at?: { index: number; of: number } }) {
  const lists = usePlannerSelector((state) => state.lists);
  const { open } = useTaskActions(task);
  const now = useNow();
  const list = lists.find((l) => l.id === task.listId);
  const parsed = task.due ? parseDue(task.due) : null;
  let time = "Any";
  if (late !== undefined && parsed) time = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][parsed.date.getDay()]!;
  else if (parsed?.hasTime) time = formatTime(parsed.date);
  // The time turns amber when the task is overdue or due within the hour.
  const soon = !task.done && parsed !== null && (late !== undefined || (parsed.hasTime && parsed.date.getTime() - now.getTime() <= 3_600_000));

  let meta: string;
  if (task.done) meta = "Done";
  else if (late !== undefined) meta = quietLate ? "" : `${late} ${late === 1 ? "day" : "days"} late`;
  else meta = list?.name ?? "";
  if (unsynced && !task.done) meta = meta ? `${meta} · not synced yet` : "not synced yet";

  return (
    <li className={`row${task.done ? " done" : ""}${late !== undefined && !task.done ? " overdue" : ""}`} data-row-id={task.id} data-done={task.done} {...(at ? { "aria-posinset": at.index + 1, "aria-setsize": at.of } : {})} style={compact ? { gridTemplateColumns: "var(--sp-16) minmax(0,1fr) auto" } : undefined}>
      {!compact && <span className={soon ? "time amber" : "time"}>{time}</span>}
      <Check task={task} />
      <button type="button" className="what link-btn" onClick={open}>{task.title}{!task.done && statusOf(task) === "blocked" && <span className="t3"> · Blocked</span>}</button>
      <span className={late !== undefined && !task.done ? "meta amber" : "meta"}>{compact ? (parsed?.hasTime ? formatTime(parsed.date) : "") : meta}</span>
    </li>
  );
}, (previous, next) => previous.task === next.task && previous.late === next.late && previous.compact === next.compact && previous.quietLate === next.quietLate && previous.unsynced === next.unsynced && previous.at?.index === next.at?.index && previous.at?.of === next.at?.of);
