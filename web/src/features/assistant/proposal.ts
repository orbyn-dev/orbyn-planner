import type { Proposal } from "../../core/planner/assistant";
import { dateKey, dueDayKey, type WeekStart } from "../../core/planner/dates";
import type { TaskList } from "../../core/planner/types";
import { parseQuickAdd } from "../tasks";

export type { Proposal, ProposalRow } from "../../core/planner/assistant";

export { proposePlan, PLAN_REMINDER } from "../../core/planner/proposePlan";

export function proposeAdd(
  text: string, remind: boolean, now: Date, lists: readonly TaskList[], weekStart: WeekStart,
): Proposal {
  const input = text.replace(/^\s*(?:remind\s+me(?:\s+to)?|add)\b\s*/i, "");
  const { title: raw, due, ...create } = parseQuickAdd(input, now, lists, weekStart);
  const title = raw.replace(/^\p{L}/u, letter =>
    /^\p{Lu}/u.test(raw.slice(letter.length)) ? letter : letter.toLocaleUpperCase());
  return {
    day: due ? dueDayKey(due) : dateKey(now),
    rows: [{
      id: "new", taskId: null, title, projectId: null, due, wasDue: null, create,
      reminder: remind && due?.includes("T") ? 0 : null,
    }],
    skippedRepeating: 0,
  };
}
