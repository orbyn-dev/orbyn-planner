import { addDays, dateKey, startOfDay } from "../../core/planner/dates";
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
