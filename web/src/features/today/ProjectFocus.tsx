import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { dateKey, parseDue } from "../../core/planner/dates";
import { statusOf } from "../../core/planner/taskStatus";
import type { PlannerState, Project, Task } from "../../core/planner/types";
import { useSlow } from "../../lib/useSlow";
import { usePlannerAccountId } from "../../state/account";
import { useFollowedChoice } from "../../state/followedChoice";
import { useRouter } from "../../state/router";
import { usePlannerSelector } from "../../state/store";
import { Icon } from "../../ui/primitives/Icon";
import { Swatch } from "../../ui/product/Swatch";
import { useUi } from "../../ui/product/UiProvider";
import { ProjectDialog, projectProgress, projectStatus, tasksOf, type ProjectStatus } from "../projects";
import { ChooseProjects } from "./ChooseProjects";
import { activeTask, byDue } from "./CurrentTask";
import { followedProjects, goalDetail } from "./followed";
import { ProjectChart } from "./ProjectChart";

const STATUS_WORDS: Record<ProjectStatus, string> = { done: "Done", late: "Late", blocked: "Blocked", behind: "Behind", on_track: "On track" };
const NEEDS_ATTENTION = new Set<ProjectStatus>(["late", "blocked", "behind"]);

const soonest = (a: Task, b: Task) => byDue(a, b) || a.id.localeCompare(b.id);
const sameTasks = (a: Task[], b: Task[]) => a.length === b.length && a.every((task, i) => task === b[i]);

/** One followed project. It takes the day, not the time, and keeps its own task list, so its history is rebuilt only when one of those changes. */
const ProjectCard = memo(function ProjectCard({ project, day }: { project: Project; day: string }) {
  const ui = useUi();
  const { navigate } = useRouter();
  const mine = useCallback((state: PlannerState) => tasksOf(state.tasks, project.id), [project.id]);
  const tasks = usePlannerSelector(mine, sameTasks);
  const { progress, status, detail } = useMemo(() => {
    const now = parseDue(day).date;
    return { progress: projectProgress(tasks, project, now), status: projectStatus(tasks, project, now), detail: goalDetail(project.goal, now) };
  }, [tasks, project, day]);
  const { current, next, blocked } = useMemo(() => {
    const open = tasks.filter((t) => !t.done).sort(soonest);
    const current = open.find(activeTask);
    return { current, next: open.find((t) => t !== current && statusOf(t) !== "blocked"), blocked: open.filter((t) => statusOf(t) === "blocked") };
  }, [tasks]);

  // Adding the first task takes the Add task button away. Focus then goes to the project's name, unless it is already somewhere.
  const name = useRef<HTMLButtonElement>(null);
  const adding = useRef(false);
  useEffect(() => {
    if (ui.newTaskOpen || !adding.current) return;
    adding.current = false;
    if (!document.activeElement || document.activeElement === document.body) name.current?.focus();
  }, [ui.newTaskOpen]);
  const addTask = () => {
    adding.current = true;
    ui.openNewTask({ projectId: project.id });
  };

  const openProject = () => navigate(`/projects/${project.id}`);
  const link = (text: string, onClick: () => void) => <button type="button" className="link-btn pf-link" onClick={onClick}>{text}</button>;
  const row = (task: Task | undefined, none: string): ReactNode => task ? link(task.title, () => ui.openTask(task.id)) : <span className="t3">{none}</span>;

  return (
    <article className="pf-card" aria-label={project.name}>
      <div className="pf-top">
        <Swatch colour={project.colour} />
        <h3><button ref={name} type="button" className="link-btn pf-link" onClick={openProject}>{project.name}</button></h3>
        {status && <span className={NEEDS_ATTENTION.has(status) ? "pf-status amber" : "pf-status"}>{STATUS_WORDS[status]}</span>}
      </div>
      {progress ? <ProjectChart name={project.name} progress={progress} detail={detail} /> : (
        <div className="pf-none">
          <span>No tasks yet</span>
          <button type="button" className="ghost sm" onClick={addTask}><Icon name="plus" small />Add task</button>
        </div>
      )}
      {progress && status !== "done" && (
        <dl className="pf-rows">
          <dt>Now</dt><dd>{row(current, "Nothing in progress")}</dd>
          <dt>Next</dt><dd>{row(next, "Nothing open")}</dd>
          {blocked.length > 0 && <><dt>Blocked</dt><dd>{blocked.length === 1 ? row(blocked[0], "") : link(`${blocked.length} tasks`, openProject)}</dd></>}
        </dl>
      )}
    </article>
  );
});

/** The bars of tf-loading: name, numbers, chart, Now and Next. */
const BARS = [["44%", "var(--sp-10)"], ["62%", "var(--sp-8)"], ["100%", "calc(var(--sp-70) + var(--sp-2))"], ["70%", "var(--sp-8)"], ["56%", "var(--sp-8)"]] as const;

/** Up to three projects followed on Today, each with its chart and what is happening in it (tf-today, tf-project-states, tf-projects-empty, tf-loading). */
export function ProjectFocus({ now }: { now: Date }) {
  const heading = useId();
  const ready = usePlannerSelector((s) => s.ready);
  const projectsKnown = usePlannerSelector((s) => s.ready || !!s.coverage?.metadata);
  const projects = usePlannerSelector((s) => s.projects);
  const [chosen, choose] = useFollowedChoice(usePlannerAccountId());
  const [dialog, setDialog] = useState<"choose" | "new" | null>(null);
  const day = dateKey(now);
  const followed = useMemo(() => followedProjects(projects, chosen, parseDue(day).date), [projects, chosen, day]);
  const active = useMemo(() => projects.filter((p) => !p.archived), [projects]);
  // Projects arrive before every task does: then the placeholders are as many as the cards will be.
  const placeholders = ready ? 0 : projectsKnown ? followed.length : 3;
  const slow = useSlow(placeholders > 0);

  // Saving can replace the button that opened the dialog, so focus goes to the one there now.
  const action = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !dialog) action.current?.focus();
    wasOpen.current = dialog !== null;
  }, [dialog]);
  const close = () => setDialog(null);

  const chooseButton = <button ref={action} type="button" className="ghost sm" disabled={!ready} onClick={() => setDialog("choose")}>Choose</button>;
  const showCards = placeholders > 0 || followed.length > 0;

  return (
    <section className="pf" aria-labelledby={heading} aria-busy={!ready || undefined}>
      <div className="pf-head">
        <h2 id={heading}>Projects in focus</h2>
        {ready && showCards && <span className="pf-legend" aria-hidden="true"><i className="pf-key" />Done<i className="pf-key pf-dash" />Pace to goal</span>}
        {showCards && chooseButton}
      </div>
      {showCards ? (
        <div className="pf-cards">
          {placeholders > 0
            ? Array.from({ length: placeholders }, (_, i) => (
              <div className="pf-card pf-wait" key={i} aria-hidden="true">
                {slow && BARS.map(([width, height]) => <span className="skel" key={width} style={{ width, height }} />)}
              </div>
            ))
            : followed.map((project) => <ProjectCard key={project.id} project={project} day={day} />)}
        </div>
      ) : (
        <div className="pf-empty">
          <span>{active.length > 0 ? "No projects chosen" : "No projects"}</span>
          {active.length > 0 ? chooseButton : <button ref={action} type="button" className="ghost sm" disabled={!ready} onClick={() => setDialog("new")}><Icon name="plus" small />New project</button>}
        </div>
      )}
      {dialog === "choose" && (
        <ChooseProjects projects={active} selected={followed.map((p) => p.id)} now={now} onSave={(ids) => { choose(ids); close(); }} onClose={close} />
      )}
      {dialog === "new" && <ProjectDialog onClose={close} />}
    </section>
  );
}
