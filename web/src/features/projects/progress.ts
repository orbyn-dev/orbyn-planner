import { dateKey } from "../../core/planner/dates";
import { statusOf } from "../../core/planner/taskStatus";
import type { Project, Task } from "../../core/planner/types";
import { addWall, daysBetween } from "../../core/planner/wall";
import { tasksOf } from "./stats";

export interface ProgressPoint {
  day: string;
  done: number;
  percent: number;
}

export interface ProjectProgress {
  /** `YYYY-MM-DD`: the day the earliest of the project's tasks was made. */
  start: string;
  /** The later of the goal and today. */
  end: string;
  /** Only set when a pace line can be drawn: the goal is after the start. */
  goal: string | null;
  total: number;
  /** One per local day, start to today inclusive. */
  points: ProgressPoint[];
  /** Where the pace line is today, 0 to 100, not rounded. */
  pace: number | null;
}

export type ProjectStatus = "done" | "late" | "blocked" | "behind" | "on_track";

/** The local day of a stored time; a future or unreadable one counts as today. */
function dayUpTo(iso: string, today: string): string {
  const day = dateKey(new Date(iso));
  return day < today ? day : today;
}

/** The first creation day, counting a future or unreadable timestamp as today. */
function startDay(tasks: readonly Task[], today: string): string {
  let start = today;
  for (const task of tasks) {
    const day = dayUpTo(task.createdAt, today);
    if (day < start) start = day;
  }
  return start;
}

/** The goal's day when a pace line can be drawn to it: only a goal after the start counts. */
function usableGoal(project: Project, start: string): string | null {
  const day = project.goal?.slice(0, 10);
  return day && day > start ? day : null;
}

/** Aggregate completions once, then index cumulative counts in the same day order as the history. */
function completionIndex(tasks: readonly Task[], today: string): { day: string; done: number }[] {
  const counts = new Map<string, number>();
  for (const task of tasks) {
    if (!task.done) continue;
    const day = dayUpTo(task.completedAt ?? task.updatedAt, today);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  let done = 0;
  return [...counts.keys()].sort().map((day) => {
    done += counts.get(day)!;
    return { day, done };
  });
}

/** Completions on or before this day, including those before the first creation day. */
function doneThrough(index: readonly { day: string; done: number }[], day: string): number {
  let low = 0;
  let high = index.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (index[middle]!.day <= day) low = middle + 1;
    else high = middle;
  }
  return index[low - 1]?.done ?? 0;
}

/** A project's history, rebuilt from the tasks it has now. Null when it has none. */
export function projectProgress(tasks: readonly Task[], project: Project, now: Date): ProjectProgress | null {
  const mine = tasksOf(tasks, project.id);
  const total = mine.length;
  if (total === 0) return null;

  const today = dateKey(now);
  const start = startDay(mine, today);
  const completed = completionIndex(mine, today);
  const points: ProgressPoint[] = [];
  for (let day = start; day <= today; day = addWall(day, 1)) {
    const done = doneThrough(completed, day);
    points.push({ day, done, percent: Math.round((done / total) * 100) });
  }

  const goal = usableGoal(project, start);
  return {
    start,
    end: goal && goal > today ? goal : today,
    goal,
    total,
    points,
    pace: goal ? Math.min(100, (daysBetween(start, today) / daysBetween(start, goal)) * 100) : null,
  };
}

/** The first rule that matches; null for a project with no tasks, or with no usable goal and nothing else to say. */
export function projectStatus(tasks: readonly Task[], project: Project, now: Date): ProjectStatus | null {
  const mine = tasksOf(tasks, project.id);
  const total = mine.length;
  if (total === 0) return null;
  const today = dateKey(now);
  // Every completed task counts by today, because completion dates are capped at today.
  const done = mine.reduce((count, task) => count + (task.done ? 1 : 0), 0);
  if (done === total) return "done";
  if (project.goal && project.goal.slice(0, 10) < today) return "late";
  if (mine.every((task) => task.done || statusOf(task) === "blocked")) return "blocked";

  const start = startDay(mine, today);
  const goal = usableGoal(project, start);
  if (!goal) return null;
  // "More than 10 points below the pace", in whole numbers so that rounding cannot move an exact 10.
  const span = daysBetween(start, goal);
  return (daysBetween(start, today) * total - done * span) * 10 > total * span ? "behind" : "on_track";
}
