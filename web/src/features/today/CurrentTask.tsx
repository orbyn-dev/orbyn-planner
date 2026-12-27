import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatDue, isOverdue, parseDue } from "../../core/planner/dates";
import { inOrder } from "../../core/planner/order";
import type { Task } from "../../core/planner/types";
import { usePlannerSelector, useStore } from "../../state/store";
import { useRouter } from "../../state/router";
import { Icon } from "../../ui/primitives/Icon";
import { Swatch } from "../../ui/product/Swatch";
import { useUi } from "../../ui/product/UiProvider";
import { projectStats } from "../projects";
import { LinkedNotes } from "../tasks";
import { daysLate } from "./focus";

const tally = (task: Task) => `${task.checklist.filter(s => s.done).length} of ${task.checklist.length}`;

function Due({ due, now }: { due: string; now: Date }) {
  const late = isOverdue(due, now);
  const days = daysLate(due, now);
  const { date, hasTime } = parseDue(due);
  const soon = hasTime && date.getTime() - now.getTime() <= 3_600_000;
  const label = formatDue(due, now).replace(/^(Today|Tomorrow)/, word => word.toLowerCase());
  return <span className={late || soon ? "amber" : "t2"}>
    {late ? days > 0 ? `${days} ${days === 1 ? "day" : "days"} late` : `Late · Due ${label}` : `Due ${label}`}
  </span>;
}

/** The task chosen in Focus now, with its next steps. On a phone it starts closed, showing only the next step. */
export function CurrentTask({ current, complete, now, phone, goal }: { current: Task; complete: (task: Task) => void; now: Date; phone: boolean; goal: string }) {
  const store = useStore();
  const { navigate } = useRouter();
  const ui = useUi();
  const tasks = usePlannerSelector(s => s.tasks);
  const ready = usePlannerSelector(s => s.ready);
  const project = usePlannerSelector(s => s.projects.find(p => p.id === current.projectId));
  const list = usePlannerSelector(s => s.lists.find(l => l.id === current.listId));
  const percent = useMemo(() => ready && project ? projectStats(tasks, project.id).percent : null, [tasks, ready, project]);
  const [expanded, expand] = useState(false);
  const collapsed = phone && !expanded;
  const steps = inOrder(current.checklist).sort((a, b) => Number(a.done) - Number(b.done));
  const cardRef = useRef<HTMLElement>(null);
  // Closed, only the next open step is left.
  const visibleSteps = collapsed ? steps.slice(0, 1).filter(s => !s.done) : steps.slice(0, 5);
  const pendingFocus = useRef<{ input: HTMLInputElement; index: number } | null>(null);
  useLayoutEffect(() => {
    const previous = pendingFocus.current;
    pendingFocus.current = null;
    if (!previous || previous.input.isConnected) return;
    const visible = cardRef.current?.querySelectorAll<HTMLInputElement>(".current-step input");
    // A completed step can move out of the five-row preview. Keep the keyboard on the next visible step.
    if (visible?.length) visible[Math.min(previous.index, visible.length - 1)]?.focus();
  }, [current.checklist]);
  const open = () => ui.openTask(current.id);

  return <section ref={cardRef} className="today-card" aria-labelledby="current-title" data-testid="today-current-task">
    {project ? <button className="link-btn current-project" data-testid="today-current-project" onClick={() => navigate(`/projects/${project.id}`)}>
      <Swatch colour={project.colour} /> {project.name}
      {percent !== null && ` · ${percent}%`}
      {goal && <span className="t3">{goal}</span>}
    </button> : list && <span className="current-project"><Swatch colour={list.colour} /> {list.name}</span>}
    <h2 id="current-title">{current.title}</h2>
    {current.due && <Due due={current.due} now={now} />}
    {visibleSteps.length > 0 && <div>
      {!collapsed && <div className="bh"><b>Checklist</b><span>{tally(current)}</span></div>}
      {visibleSteps.map((step, index) => <label className="current-step" key={step.id}>
        <input type="checkbox" className="check" data-testid="today-current-step" checked={step.done} disabled={!ready}
          onChange={event => {
            if (document.activeElement === event.currentTarget) pendingFocus.current = { input: event.currentTarget, index };
            store.updateTask(current.id, { checklist: current.checklist.map(item => item.id === step.id ? { ...item, done: event.target.checked } : item) });
          }} />
        <span>{step.title}</span>
      </label>)}
      {!collapsed && steps.length > 5 && <button className="link-btn" onClick={open}>Show all {steps.length}</button>}
    </div>}
    {!collapsed && <LinkedNotes taskId={current.id} onShowAll={open} />}
    <div className="line">
      {phone && <button className="ghost sm" aria-expanded={expanded} onClick={() => expand(!expanded)}><Icon name="down" small />{expanded ? "Collapse" : "Expand"}</button>}
      {!collapsed && <button className="ghost sm" data-testid="today-current-open" onClick={open}>Open task</button>}
      <button className="ghost sm" data-testid="today-current-complete" onClick={() => complete(current)}>Complete</button>
    </div>
  </section>;
}
