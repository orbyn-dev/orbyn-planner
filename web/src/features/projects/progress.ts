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

/** A project's history, rebuilt from the tasks it has now. Null when it has none. */
export function projectProgress(tasks: readonly Task[], project: Project, now: Date): ProjectProgress | null {
  const mine = tasksOf(tasks, project.id);
  const total = mine.length;
  if (total === 0) return null;

  const today = dateKey(now);
  const start = mine.map((t) => dayUpTo(t.createdAt, today)).sort()[0]!;
  const doneDays = mine.filter((t) => t.done).map((t) => dayUpTo(t.completedAt ?? t.updatedAt, today));
  const points: ProgressPoint[] = [];
  for (let day = start; day <= today; day = addWall(day, 1)) {
    const done = doneDays.filter((d) => d <= day).length;
    points.push({ day, done, percent: Math.round((done / total) * 100) });
  }

  const day = project.goal?.slice(0, 10);
  const goal = day && day > start ? day : null;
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
  const progress = projectProgress(tasks, project, now);
  if (!progress) return null;
  const { start, goal, total, points } = progress;
  const today = dateKey(now);
  const done = points.at(-1)!.done;
  const open = tasksOf(tasks, project.id).filter((t) => !t.done);

  if (done === total) return "done";
  if (project.goal && project.goal.slice(0, 10) < today) return "late";
  if (open.every((t) => statusOf(t) === "blocked")) return "blocked";
  if (!goal) return null;
  // "More than 10 points below the pace", in whole numbers so that rounding cannot move an exact 10.
  const span = daysBetween(start, goal);
  return (daysBetween(start, today) * total - done * span) * 10 > total * span ? "behind" : "on_track";
}
