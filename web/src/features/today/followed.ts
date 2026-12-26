import { MONTHS, WEEKDAYS, addDays, dateKey, parseDue, startOfDay } from "../../core/planner/dates";
import type { Project } from "../../core/planner/types";
import { MAX_FOLLOWED } from "../../state/followedChoice";

/**
 * The projects Today follows. A chosen list is kept in its order; with no choice (null), the goals in the next 30 days, nearest
 * first. Archived and missing projects are left out, and a choice is never topped up.
 */
export function followedProjects(projects: readonly Project[], chosen: readonly string[] | null, now: Date): Project[] {
  const today = dateKey(now);
  const last = dateKey(addDays(startOfDay(now), 30));
  const followed = chosen
    ? [...new Set(chosen)].flatMap((id) => projects.filter((p) => p.id === id && !p.archived))
    : projects
        .filter((p) => !p.archived && p.goal !== null && p.goal.slice(0, 10) >= today && p.goal.slice(0, 10) <= last)
        .sort((a, b) => a.goal!.localeCompare(b.goal!));
  return followed.slice(0, MAX_FOLLOWED);
}

/** "goal 14 Nov", with the year when it is not this year. */
const goalDate = (date: Date, now: Date) => {
  const day = `goal ${date.getDate()} ${MONTHS[date.getMonth()]!.slice(0, 3)}`;
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`;
};

/** "goal today", "goal tomorrow", "goal Wednesday" (the next six days), "goal 14 Nov" (with the year when it is not this one); and backwards: "goal yesterday", the weekday, the date. */
export function goalLabel(goal: string, now: Date): string {
  const date = parseDue(goal).date;
  const diff = Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff === 0) return "goal today";
  if (diff === 1) return "goal tomorrow";
  if (diff === -1) return "goal yesterday";
  if (Math.abs(diff) <= 6) return `goal ${WEEKDAYS[date.getDay()]}`;
  return goalDate(date, now);
}

/** The goal as a project card and the Choose dialog say it: a passed one is always a date ("goal 4 Nov"), and there may be none. */
export function goalDetail(goal: string | null, now: Date): string {
  if (!goal) return "no goal";
  return goal.slice(0, 10) < dateKey(now) ? goalDate(parseDue(goal).date, now) : goalLabel(goal, now);
}
