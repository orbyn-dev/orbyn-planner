import { useMemo, type ReactNode } from "react";
import { formatTime, parseDue, shortDay } from "../../core/planner/dates";
import type { LedgerRow } from "../../core/planner/dayLedger";
import { STATUS_LABELS, statusOf, type Status } from "../../core/planner/taskStatus";
import { usePlannerSelector } from "../../state/store";
import { useUi } from "../../ui/product/UiProvider";
import { Check } from "../tasks";

function status(row: LedgerRow, current: Status) {
  if (row.state === "dropped") return "Dropped";
  if (row.doneAt) return `Ticked ${formatTime(new Date(row.doneAt))}`;
  if (!row.due) return "Moved";
  const { date, hasTime } = parseDue(row.due);
  if (row.state === "moved") return `Moved to ${shortDay(date)}`;
  if (current !== "todo") return STATUS_LABELS[current];
  return hasTime ? `Not started, due ${formatTime(date)}` : "Any";
}

interface LedgerListProps {
  title: string;
  rows: readonly LedgerRow[];
  actions?: (row: LedgerRow) => ReactNode;
}

export function LedgerList({ title, rows, actions }: LedgerListProps): ReactNode {
  const ui = useUi();
  const tasks = usePlannerSelector((state) => state.tasks);
  const projects = usePlannerSelector((state) => state.projects);
  const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  if (!rows.length) return null;
  return (
    <section>
      <h2 className="ledger-heading">{title} <small>{rows.length}</small></h2>
      <ul aria-label={title}>
        {rows.map((row) => {
          const task = row.state === "dropped" ? null : byId.get(row.taskId);
          const project = projects.find((p) => p.id === row.projectId);
          const label = (
            <>
              <span>{row.title}</span>
              <small className="ledger-meta">
                {project && <span>{project.name}</span>}
                <span>{status(row, task ? statusOf(task) : "todo")}</span>
              </small>
            </>
          );
          return (
            <li className="ledger-row" key={row.taskId}>
              {task && (task.repeat && row.state === "done"
                ? <input className="check" type="checkbox" aria-label={`Complete ${row.title}`} checked disabled />
                : <Check task={task} />)}
              {task
                ? <button type="button" className="ledger-label" onClick={() => ui.openTask(task.id)}>{label}</button>
                : <div className="ledger-label">{label}</div>}
              {actions?.(row)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
