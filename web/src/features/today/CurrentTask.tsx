import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { compareDue, dateKey, formatDue, isOverdue, parseDue } from "../../core/planner/dates";
import { daysBetween } from "../../core/planner/wall";
import { inOrder } from "../../core/planner/order";
import type { Task } from "../../core/planner/types";
import { usePlannerSelector, useStore } from "../../state/store";
import { useRouter } from "../../state/router";
import { Swatch } from "../../ui/product/Swatch";
import { useUi } from "../../ui/product/UiProvider";
import { projectStats } from "../projects";
import { isOpen, LinkedNotes } from "../tasks";

export const activeTask = (task: Task) => isOpen(task) && task.status === "in_progress";
export const byDue = (a: Task, b: Task) => compareDue(a.due, b.due) || a.title.localeCompare(b.title);
const tally = (task: Task) => `${task.checklist.filter(s => s.done).length} of ${task.checklist.length}`;

type Actions = { current: Task; complete: (task: Task) => void };

export function InProgress({ tasks, current, complete, unsynced }: Actions & { tasks: Task[]; unsynced: Set<string> }) {
  const { selectToday } = useUi();
  const projects = usePlannerSelector(s => s.projects);
  const lists = usePlannerSelector(s => s.lists);
  const [expanded, expand] = useState(false);
  const limit = expanded ? tasks.length : Math.max(5, tasks.indexOf(current) + 1);
  return <>
    <div className="bh"><b>In progress</b><span>{tasks.length}</span></div>
    <ul aria-label="In progress" data-testid="today-in-progress">
      {tasks.slice(0, limit).map(task => {
        const selected = task === current;
        const meta = task.checklist.length ? tally(task) :
          projects.find(p => p.id === task.projectId)?.name ?? lists.find(l => l.id === task.listId)?.name;
        return <li className="row active-row" key={task.id} data-testid="today-in-progress-row"
          data-row-id={task.id} aria-current={selected || undefined}>
          <label><input type="checkbox" className="check" aria-label={`Complete ${task.title}`}
            checked={false} onChange={() => complete(task)} /></label>
          <button className="what link-btn" aria-current={selected || undefined} onClick={() => selectToday(task.id)}>{task.title}</button>
          <span className="meta">{meta}{unsynced.has(task.id) && " · not synced yet"}</span>
        </li>;
      })}
    </ul>
    {tasks.length > limit && <button className="link-btn" onClick={() => expand(true)}>Show all {tasks.length}</button>}
  </>;
}

function Due({ due, now }: { due: string; now: Date }) {
  const late = isOverdue(due, now);
  const days = daysBetween(due, dateKey(now));
  const { date, hasTime } = parseDue(due);
  const soon = hasTime && date.getTime() - now.getTime() <= 3_600_000;
  const label = formatDue(due, now).replace(/^(Today|Tomorrow)/, word => word.toLowerCase());
  return <span className={late || soon ? "amber" : "t2"}>
    {late ? days > 0 ? `${days} ${days === 1 ? "day" : "days"} late` : `Late · Due ${label}` : `Due ${label}`}
  </span>;
}

export function EmptyCurrent() {
  const { navigate } = useRouter();
  return <section className="today-card" aria-labelledby="current-title" data-testid="today-current-empty">
    <h2 id="current-title">Nothing in progress</h2>
    <p>Set a task to In progress and it shows here.</p>
    <button className="ghost" onClick={() => navigate("/tasks")}>Choose a task</button>
  </section>;
}

export function CurrentTask({ current, complete, now, phone, goal }: Actions & { now: Date; phone: boolean; goal: string }) {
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
      {goal && <span className="t2">{goal}</span>}
    </button> : list && <span className="current-project"><Swatch colour={list.colour} /> {list.name}</span>}
    <h2 id="current-title">{current.title}</h2>
    {collapsed && steps[0] && !steps[0].done && <span>{steps[0].title}</span>}
    {phone && <button className="ghost" aria-expanded={expanded} onClick={() => expand(!expanded)}>{expanded ? "Collapse" : "Expand"}</button>}
    {!collapsed && <>
      {current.due && <Due due={current.due} now={now} />}
      {steps.length > 0 && <div>
        <div className="bh"><b>Checklist</b><span>{tally(current)}</span></div>
        {steps.slice(0, 5).map((step, index) => <label className="current-step" key={step.id}>
          <input type="checkbox" className="check" data-testid="today-current-step" checked={step.done} disabled={!ready}
            onChange={event => {
              if (document.activeElement === event.currentTarget) pendingFocus.current = { input: event.currentTarget, index };
              store.updateTask(current.id, { checklist: current.checklist.map(item => item.id === step.id ? { ...item, done: event.target.checked } : item) });
            }} />
          <span>{step.title}</span>
        </label>)}
        {steps.length > 5 && <button className="link-btn" onClick={open}>Show all {steps.length}</button>}
      </div>}
      <LinkedNotes taskId={current.id} onShowAll={open} />
      <div className="line">
        <button className="ghost" data-testid="today-current-open" onClick={open}>Open task</button>
        <button className="ghost" data-testid="today-current-complete" onClick={() => complete(current)}>Complete</button>
      </div>
    </>}
  </section>;
}
