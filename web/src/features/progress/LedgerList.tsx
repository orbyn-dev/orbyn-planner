import { openExternal } from "../../lib/links";
import { useMemo, type ReactNode } from "react";
import { formatTime, parseDue, shortDay } from "../../core/planner/dates";
import type { LedgerRow } from "../../core/planner/dayLedger";
import { STATUS_LABELS, statusOf, type Status } from "../../core/planner/taskStatus";
import { usePlannerSelector } from "../../state/store";
import { useUi } from "../../ui/product/UiProvider";
import { unplannedWork, type WorkItem } from "../../core/planner/engineeringWork";
import type { Engineering } from "../../state/engineeringLink";
import { WorkRows, workLabel } from "./LinksPage";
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
  compact?: boolean;
  before?: ReactNode;
  app?: Engineering;
  work?: WorkItem[];
  day?: string;
  actions?: (row: LedgerRow) => ReactNode;
}

export function OutsidePlan({ app, day, rows, compact, project }: {
  app: Engineering; day: string; rows: LedgerRow[]; compact?: boolean; project?: string | null;
}) {
  const work = app.snapshot ? unplannedWork(app.links, app.snapshot, day)
    .filter(i => project === undefined || app.links.projects[i.projectId] === project) : [];
  return <>
    <LedgerList title="Finished, not planned" rows={rows} app={app} day={day} compact={compact}
      work={work.filter(i => i.state === "merged")} />
    <LedgerList title="Not planned" rows={[]} app={app} day={day} compact={compact}
      work={work.filter(i => i.state !== "merged")} />
  </>;
}

export function LedgerList({ title, rows, actions, compact, before, app, work = [], day }: LedgerListProps): ReactNode {
  const ui = useUi();
  const tasks = usePlannerSelector((state) => state.tasks);
  const projects = usePlannerSelector((state) => state.projects);
  const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  if (!rows.length && !before && !work.length) return null;
  return (
    <section>
      <h2 className="ledger-heading">{title} {!before && <small>{rows.length + work.length}</small>}</h2>
      {before}
      <ul aria-label={title}>
        {rows.map((row) => {
          const task = row.state === "dropped" ? null : byId.get(row.taskId);
          const project = projects.find((p) => p.id === row.projectId);
          const item = app?.snapshot?.items.find(i => app.links.items[i.key] === row.taskId);
          const detail = item && (row.state === "open" || row.state === "done") ? workLabel(item) : null;
          const time = row.doneAt ? formatTime(new Date(row.doneAt)) : row.due?.slice(11) || "Any";
          const label = compact && (row.state === "open" || row.state === "done") ? (
            <>
              <small>{time}</small>
              <span>{row.title}</span>
              {detail && <small>{detail}</small>}
            </>
          ) : (
            <>
              <span>{row.title}</span>
              <small className="ledger-meta">
                {project && <span>{project.name}</span>}
                {!(detail && item?.url) && <span>{detail ?? status(row, task ? statusOf(task) : "todo")}</span>}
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
              {detail && item?.url && !compact && <button className="engineering-open" onClick={() => openExternal(item.url!)}>{detail}</button>}
              {actions?.(row)}
            </li>
          );
        })}
        {app && day && <WorkRows app={app} rows={work} day={day} compact={compact} />}
      </ul>
    </section>
  );
}
