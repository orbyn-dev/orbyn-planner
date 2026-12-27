import { PRIORITIES, type Project, type Task } from "../../core/planner/types";
import { compareDue, dateKey, dueDayKey, isOverdue } from "../../core/planner/dates";
import { statusOf } from "../../core/planner/taskStatus";
import { daysBetween } from "../../core/planner/wall";

export type FocusReason = "late_project" | "in_progress" | "late" | "due_today" | "next_project";

export interface FocusItem {
  task: Task;
  reason: FocusReason;
  label: string;
}

/** A late task outside the followed projects is left alone once it is more than this many days late. */
export const OLD_AFTER_DAYS = 30;
const SUGGESTIONS = 3;

/** Whole local calendar days since the due day, never below 0. */
export const daysLate = (due: string, now: Date): number => Math.max(0, daysBetween(due, dateKey(now)));

/** `rank` is the rule's place in the order of rules, 1 to 6. */
interface Candidate extends FocusItem {
  rank: number;
}

/** Within a rule, and for the Next task on a project card: the earlier due date (undated last), then higher priority, title and id. */
export const byTies = (a: Task, b: Task) =>
  compareDue(a.due, b.due) || PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

/** The first of rules 1 to 5 that the task matches, or null. */
function match(task: Task, project: Project | undefined, today: string, now: Date): Candidate | null {
  const late = task.due !== null && isOverdue(task.due, now);
  if (late && project) return { task, rank: 1, reason: "late_project", label: `Late in ${project.name}` };
  if (statusOf(task) === "in_progress") return { task, rank: 2, reason: "in_progress", label: "In progress" };
  if (task.due === null) return null;
  if (late) return daysLate(task.due, now) <= OLD_AFTER_DAYS ? { task, rank: 3, reason: "late", label: "Late" } : null;
  const ahead = daysBetween(today, dueDayKey(task.due));
  if (ahead === 0) return { task, rank: 4, reason: "due_today", label: "Due today" };
  if (project && ahead <= 6) return { task, rank: 5, reason: "next_project", label: `Next in ${project.name}` };
  return null;
}

/** Up to three open tasks to work on first, each under the first rule it matches. Blocked and deleted tasks are left out. */
export function focusTasks(tasks: readonly Task[], followed: readonly Project[], now: Date): FocusItem[] {
  const today = dateKey(now);
  const projects = new Map(followed.map((p) => [p.id, p]));
  const found: Candidate[] = [];
  // The next open, unblocked task of each followed project, and what rules 1 to 5 made of it.
  const next = new Map<Project, { task: Task; taken: boolean }>();
  for (const task of tasks) {
    if (task.done || task.deletedAt !== null || statusOf(task) === "blocked") continue;
    const project = task.projectId === null ? undefined : projects.get(task.projectId);
    const candidate = match(task, project, today, now);
    if (candidate) found.push(candidate);
    if (!project) continue;
    const best = next.get(project);
    if (!best || byTies(task, best.task) < 0) next.set(project, { task, taken: candidate !== null });
  }
  // Rule 6: a project whose next task is already in adds nothing more.
  for (const [project, { task, taken }] of next) {
    if (!taken) found.push({ task, rank: 6, reason: "next_project", label: `Next in ${project.name}` });
  }
  return found
    .sort((a, b) => a.rank - b.rank || byTies(a.task, b.task))
    .slice(0, SUGGESTIONS)
    .map(({ task, reason, label }) => ({ task, reason, label }));
}
