import { useCallback, useMemo, useState } from "react";
import { statusOf } from "../../core/planner/taskStatus";
import { useNow } from "../../state/clock";
import { usePrefs } from "../../state/prefs";
import { Link } from "../../state/router";
import { useUi } from "../../ui/product/UiProvider";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";
import { usePageAction } from "../../ui/product/PageAction";
import { VirtualList } from "../../ui/primitives/VirtualList";
import { EmptyState } from "../../ui/primitives/EmptyState";
import { Icon } from "../../ui/primitives/Icon";
import { addDays, dateKey, dateOf, formatDue, MONTHS, WEEKDAYS, weekOrder, weekStartOf } from "../../core/planner/dates";
import { usePlannerSelector, useStore } from "../../state/store";
import type { Project, Task } from "../../core/planner/types";
import { dueText, needsAction } from "../tasks";
import { useTaskActions } from "../tasks";
import { Swatch } from "../../ui/product/Swatch";
import { CardMenu, cardLabel, laneForKey } from "../tasks";
import { undoableTasks } from "../../core/planner/taskRepeat";
import { focusCard } from "../../lib/focus";
import { ProjectDialog } from "./ProjectDialog";
import { groupBySection, projectStats, tasksOf, type Lane } from "./stats";

type Tab = "tasks" | "board" | "calendar";

/** A task in a project: check, title, and when it is due. */
function ProjectRow({ task }: { task: Task }) {
  const { toggle, open } = useTaskActions(task);
  const now = useNow();
  const act = needsAction(task, now);
  return (
    <li className={task.done ? "pp-row done" : "pp-row"} data-row-id={task.id} data-done={task.done}>
      <input type="checkbox" className="check" checked={task.done} aria-label={`Complete ${task.title}`} onChange={(e) => toggle(e.target.checked)} />
      <button type="button" className="what link-btn" onClick={open}>{task.title}</button>
      <span className={act ? "when amber" : "when"}>{task.done ? "Done" : dueText(task, now)}</span>
    </li>
  );
}

function SectionHeader({ project, lane, index, count }: { project: Project; lane: Lane; index: number; count: number }) {
  const store = useStore();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(lane.name);
  const done = lane.tasks.filter((t) => t.done).length;
  const section = lane.sectionId;

  const save = () => {
    if (section && name.trim()) store.renameSection(project.id, section, name);
    setRenaming(false);
  };

  return (
    <div className="pp-sechead">
      {renaming && section ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input className="inp" aria-label="Section name" value={name} autoFocus onChange={(e) => setName(e.target.value)} onBlur={save} />
        </form>
      ) : (
        <b>{lane.name}</b>
      )}
      <span className="pp-tools group-tools">
        {section && (
          <>
            <button type="button" className="icon-btn" aria-label={`Move ${lane.name} up`} disabled={index === 0} onClick={() => store.moveSection(project.id, section, "up")}>
              <span style={{ display: "inline-flex", transform: "rotate(180deg)" }}><Icon name="down" small /></span>
            </button>
            <button type="button" className="icon-btn" aria-label={`Move ${lane.name} down`} disabled={index >= count - 1} onClick={() => store.moveSection(project.id, section, "down")}>
              <Icon name="down" small />
            </button>
            <button type="button" className="icon-btn" aria-label={`Rename ${lane.name}`} onClick={() => { setName(lane.name); setRenaming(true); }}>
              <Icon name="edit" small />
            </button>
            <button type="button" className="icon-btn" aria-label={`Delete ${lane.name}`} onClick={() => store.deleteSection(project.id, section)}>
              <Icon name="x" small />
            </button>
          </>
        )}
        <span className="pp-count">{done} of {lane.tasks.length}</span>
      </span>
    </div>
  );
}

function TasksTab({ project }: { project: Project }) {
  const store = useStore();
  const tasks = usePlannerSelector((state) => state.tasks);
  const [newSection, setNewSection] = useState("");
  const lanes = groupBySection(project, tasks);
  const stats = projectStats(tasks, project.id);
  const realSections = lanes.filter((l) => l.sectionId !== null);

  return (
    <div className="pp-cols">
      <div>
        {lanes.map((lane, i) => (
          <section key={lane.sectionId ?? "none"} aria-label={lane.name} className={i === 0 ? "pp-sec" : "pp-sec"}>
            <SectionHeader project={project} lane={lane} index={realSections.indexOf(lane)} count={realSections.length} />
            {lane.tasks.length === 0 ? (
              <p className="quiet note" style={{ padding: "var(--sp-6) 0" }}>No tasks in this section.</p>
            ) : (
              <VirtualList totalCount={stats.total} items={lane.tasks} getKey={(t) => t.id}>
                {(t) => <ProjectRow task={t} />}
              </VirtualList>
            )}
          </section>
        ))}
        <form
          className="pp-addsec inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newSection.trim()) return;
            store.addSection(project.id, newSection);
            setNewSection("");
          }}
        >
          <input className="field" aria-label="New section name" placeholder="Add a section" value={newSection} onChange={(e) => setNewSection(e.target.value)} />
          <button type="submit" className="btn ghost sm" disabled={!newSection.trim()}>Add section</button>
        </form>
      </div>
      <aside className="pp-aside" aria-label="Progress">
        <div className="pp-sub">Progress</div>
        <div className="meter pp-progress" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={stats.percent}><i style={{ width: `${stats.percent}%` }} /></div>
        <div className="pp-kv"><span>Done</span><b>{stats.done} of {stats.total} tasks</b></div>
        <div className="pp-kv"><span>Next</span><b>{stats.next?.title ?? "Nothing open"}</b></div>
      </aside>
    </div>
  );
}

function ProjectCard({ task, lanes, laneKey, index, of, move, onDragging }: {
  task: Task;
  lanes: { key: string; label: string }[];
  laneKey: string;
  index: number;
  of: number;
  move: (key: string) => void;
  onDragging: (id: string | null) => void;
}) {
  const { openTask: open } = useUi();
  const now = useNow();
  const lane = lanes.find((l) => l.key === laneKey)!;
  return (
    <li
      className={task.done ? "tcard done" : "tcard"}
      data-row-id={task.id}
      data-done={task.done}
      tabIndex={0}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", task.id);
        e.dataTransfer.effectAllowed = "move";
        onDragging(task.id);
      }}
      onDragEnd={() => onDragging(null)}
      aria-label={cardLabel(task.title, lane.label, index, of)}
      onKeyDown={(e) => {
        const to = laneForKey(e, lanes, laneKey);
        if (to === null) return;
        e.preventDefault();
        move(to);
        focusCard(task.id);
      }}
    >
      <button type="button" className="tt tc-title link-btn" onClick={() => open(task.id)}>{task.title}{!task.done && statusOf(task) === "blocked" && <span className="t3"> · Blocked</span>}</button>
      <span className={needsAction(task, now) ? "m tc-meta amber" : "m tc-meta"}>{task.done ? "Done" : task.due ? formatDue(task.due, now) : ""}</span>
      <CardMenu title={task.title} lanes={lanes} current={laneKey} done={task.done} onOpen={() => open(task.id)} onMarkDone={() => { move("done"); focusCard(task.id); }} onMove={(k) => { move(k); focusCard(task.id); }} />
    </li>
  );
}

function BoardTab({ project }: { project: Project }) {
  const store = useStore();
  const ui = useUi();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const onDragging = (id: string | null) => {
    setDragging(id);
    setOver(null);
  };
  const tasks = usePlannerSelector((state) => state.tasks);
  const lanes = groupBySection(project, tasks).map((l) => ({ ...l, tasks: l.tasks.filter((t) => !t.done) }));
  const visible = lanes.filter((l) => l.sectionId !== null || l.tasks.length > 0 || lanes.length === 1);
  const finished = tasksOf(tasks, project.id).filter((t) => t.done);
  const all: { key: string; name: string; tasks: Task[]; done?: boolean }[] = [
    ...visible.map((l) => ({ key: l.sectionId ?? "none", name: l.name, tasks: l.tasks })), // a project with no sections has one "Tasks" lane (the status lanes belong to the Tasks board)
    { key: "done", name: "Done", tasks: finished, done: true },
  ];
  const laneChoices = all.map((l) => ({ key: l.key, label: l.name }));
  const move = (task: Task, key: string) => {
    const target = all.find((l) => l.key === key)!;
    if (target.tasks.includes(task)) return;
    const { undo } = undoableTasks(store, () => {
      if (key === "done") {
        store.setDone(task.id, true);
        return;
      }
      if (task.done) store.setDone(task.id, false);
      store.updateTask(task.id, { sectionId: key === "none" ? null : key });
    });
    if (key === "done") ui.showToast("Marked done.", undo, { focusRowOnUndo: task.id, ms: 5_000, spoken: "Marked done" });
    else if (task.done) ui.showToast(`Moved “${task.title}” to ${target.name}.`, undo, { focusRowOnUndo: task.id });
    else ui.showToast(`Moved to ${target.name}.`, undo, { focusRowOnUndo: task.id, spoken: `Moved “${task.title}” to ${target.name}` });
  };
  return (
    <>
    <div className="pp-board board" style={{ gridTemplateColumns: `repeat(${all.length}, minmax(0, 1fr))` }}>
      {all.map((lane) => (
        <section
          key={lane.key}
          className={over === lane.key ? "lane drop" : "lane"}
          aria-label={lane.name}
          onDragOver={(e) => {
            if (dragging === null) return;
            e.preventDefault();
            setOver(lane.key);
          }}
          onDragLeave={(e) => {
            if (over === lane.key && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
          }}
          onDrop={(e) => {
            if (dragging === null) return;
            e.preventDefault();
            onDragging(null);
            if (e.dataTransfer.getData("text/plain") !== dragging) return;
            const task = tasks.find((t) => t.id === dragging && t.projectId === project.id && !t.deletedAt);
            if (task) move(task, lane.key);
          }}
        >
          <h2 className="lane-h">{lane.name}<span>{lane.tasks.length}</span></h2>
          <VirtualList totalCount={tasks.length} className="cards" items={lane.tasks} getKey={(t) => t.id} pinnedKeys={dragging ? [dragging] : []}>
            {(t, i) => (
              <ProjectCard
                task={t} lanes={laneChoices} laneKey={lane.key} index={i} of={lane.tasks.length}
                move={(key) => move(t, key)} onDragging={onDragging}
              />
            )}
          </VirtualList>
          {over === lane.key && <p className="t3 drop-hint">Drop to move to {lane.name}</p>}
        </section>
      ))}
    </div>
    <p className="pp-hint board-hint">
      <kbd>Tab</kbd> reaches a card · <kbd>Enter</kbd> or <kbd>Space</kbd> on … opens the menu · <kbd>Alt+←</kbd> <kbd>Alt+→</kbd> move the card one lane.
    </p>
  </>
  );
}

/** That project's tasks on the month grid. */
function CalendarTab({ project }: { project: Project }) {
  const tasks = usePlannerSelector((state) => state.tasks);
  const { prefs } = usePrefs();
  const { openTask: open } = useUi();
  const now = useNow();
  const [anchor, setAnchor] = useState(() => dateKey(new Date(now.getFullYear(), now.getMonth(), 1)));
  const first = dateOf(anchor);
  const gridStart = weekStartOf(first, prefs.weekStart);
  const days = Array.from({ length: 42 }, (_, i) => dateKey(addDays(gridStart, i)));
  const shownDays = days.slice(0, 35).concat(dateOf(days[35]!).getMonth() === first.getMonth() ? days.slice(35) : []);
  const mine = tasksOf(tasks, project.id);
  const undated = mine.filter((t) => t.due === null && !t.done).length;
  const order = weekOrder(prefs.weekStart);
  const today = dateKey(now);
  const step = (n: number) => setAnchor(dateKey(new Date(first.getFullYear(), first.getMonth() + n, 1)));

  return (
    <>
      <div className="pp-calbar">
        <button type="button" className="icon-btn" aria-label="Previous month" title="Previous month" onClick={() => step(-1)}><Icon name="left" small /></button>
        <b aria-live="polite">{MONTHS[first.getMonth()]} {first.getFullYear()}</b>
        <button type="button" className="icon-btn" aria-label="Next month" title="Next month" onClick={() => step(1)}><Icon name="right" small /></button>
        {undated > 0 && <span className="t3" style={{ marginLeft: "auto" }}>{undated} {undated === 1 ? "task has" : "tasks have"} no date</span>}
      </div>
      <div className="pp-cal" role="grid" aria-label="Project calendar">
        <div className="cv-mhead" role="row">
          {order.map((d) => (
            <span className="cv-mh" role="columnheader" key={d}>{WEEKDAYS[d]!.slice(0, 3)}</span>
          ))}
        </div>
        <div className="cv-mgrid">
          {shownDays.map((day) => {
            const date = dateOf(day);
            const here = mine.filter((t) => t.due !== null && t.due.slice(0, 10) === day);
            const cls = ["cv-md", day === today ? "today" : "", date.getMonth() === first.getMonth() ? "" : "out"].filter(Boolean).join(" ");
            return (
              <div className={cls} role="gridcell" key={day} data-day={day}>
                <span className="cv-n">{date.getDate()}</span>
                {here.map((t) => (
                  <button key={t.id} type="button" className={t.done ? "cv-mchip done" : "cv-mchip"} data-row-id={t.id} onClick={() => open(t.id)}>
                    <Swatch colour={project.colour} />
                    <span className="cv-mtitle">{t.title}</span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** The shell page action for a project page: Add task, starting in this project. A small component keeps the action's callback tied to the project id. */
function ProjectAction({ projectId }: { projectId: string }) {
  const { openNewTask } = useUi();
  const startAddTask = useCallback(() => openNewTask({ projectId }), [openNewTask, projectId]);
  usePageAction({ label: "Add task", icon: "plus", onClick: startAddTask });
  return null;
}

export function ProjectPage({ id }: { id: string }) {
  const store = useStore();
  const projects = usePlannerSelector((state) => state.projects);
  const tasks = usePlannerSelector((state) => state.tasks);
  const ready = usePlannerSelector((state) => state.ready);
  const now = useNow();
  const ui = useUi();
  // The shell top row (which owns the Add task page action) is not drawn on a phone, so the project page keeps its own Add task there.
  const phone = useMediaQuery(PHONE_QUERY);
  const [tab, setTab] = useState<Tab>("tasks");
  const [editing, setEditing] = useState(false);
  const project = projects.find((p) => p.id === id);
  const stats = useMemo(() => projectStats(tasks, id), [tasks, id]);
  if (!project) {
    return ready ? (
      <EmptyState title="Project not found" body="It may have been removed on another device.">
        <Link to="/projects" className="btn">All projects</Link>
      </EmptyState>
    ) : null;
  }

  const sub = [project.goal && `Due ${formatDue(project.goal, now)}`, `${stats.percent}%`, project.archived && "Done"].filter(Boolean).join(" · ");

  return (
    <div className="pg">
      <ProjectAction projectId={project.id} />
      <div className="pp-head">
        <h1>
          <Swatch colour={project.colour} /> {project.name}
        </h1>
        <span className="page-sub">{sub}</span>
        <div className="pg-acts">
          {phone && (
            <button type="button" className="btn keep" onClick={() => ui.openNewTask({ projectId: project.id })}>
              <Icon name="plus" small />
              Add task
            </button>
          )}
          <Link to="/projects" className="btn ghost sm">All projects</Link>
          <button type="button" className="btn ghost sm" onClick={() => setEditing(true)}>Edit</button>
          <button type="button" className="btn ghost sm" onClick={() => store.updateProject(project.id, { archived: !project.archived })}>
            {project.archived ? "Reopen" : "Mark done"}
          </button>
        </div>
      </div>
      <div role="tablist" aria-label="Project views" className="pg-tabs">
        {(["tasks", "board", "calendar"] as const).map((t) => (
          <button key={t} type="button" role="tab" id={`ptab-${t}`} aria-selected={tab === t} aria-controls="ptab-panel" className={tab === t ? "pg-tab on" : "pg-tab"} onClick={() => setTab(t)}>
            {t[0]!.toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="ptab-panel" aria-labelledby={`ptab-${tab}`} className="pp-panel">
        {tab === "tasks" ? <TasksTab project={project} /> : tab === "board" ? <BoardTab project={project} /> : <CalendarTab project={project} />}
      </div>
      {editing && <ProjectDialog project={project} onClose={() => setEditing(false)} />}
    </div>
  );
}
