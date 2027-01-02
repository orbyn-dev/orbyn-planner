import { makeDue } from "../../core/planner/dates";
import { addWall } from "../../core/planner/wall";
import type { AssistantProfile, Level } from "../../state/assistantProfile";
import type { Proposal } from "./proposal";

export type Decision = "apply" | "propose" | "refuse";

const order: Level[] = ["free", "ask", "say", "me"];

function rule({ rules }: AssistantProfile, { rows, wholeDay }: Proposal) {
  if (!wholeDay && rows.every(r => r.taskId === null)) return "remind";
  if (!wholeDay && rows.every(r => r.taskId !== null)) return "move";
  return order.indexOf(rules.remind) > order.indexOf(rules.move) ? "remind" : "move";
}

export function decide(profile: AssistantProfile, proposal: Proposal, from: "typed" | "first" | "model", now: Date): Decision {
  const level = profile.rules[rule(profile, proposal)];
  if (level === "me" || (level === "say" && from === "first")) return "refuse";
  const { rows } = proposal;
  if (level !== "free" || from !== "typed") return "propose";
  const at = makeDue(now, true);
  const clear = rows.every(({ create, title, due, reminder }) => due !== null && /T(?:[01]\d|2[0-3]):[0-5]\d$/.test(due)
    && addWall(due, 0, -(reminder ?? 0)) > at && !(create && /^(?:at|on|by|in)$/i.test(title)));
  return rows.length && clear ? "apply" : "propose";
}

export function refusal(profile: AssistantProfile, proposal: Proposal) {
  return rule(profile, proposal) === "move"
    ? "You asked me to leave moves to you." : "You asked me to leave reminders to you.";
}
