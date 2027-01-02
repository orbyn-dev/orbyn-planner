import { expect, it } from "vitest";
import type { AssistantProfile, Level } from "../../state/assistantProfile";
import { proposeAdd } from "./proposal";
import { decide } from "./rules";

function profile(remind: Level, move: Level): AssistantProfile {
  return { name: "Orb", shape: "round", color: "ink", rules: { remind, move }, speak: "never",
    paused: false, schedule: { morning: false, evening: false }, ran: {}, notes: [] };
}

const now = new Date(2026, 11, 29, 10);
const add = proposeAdd("Remind me to call Sam at 3pm", true, now, [], "mon");
const move = { ...add.rows[0]!, taskId: "existing", create: null };
const mixed = { ...add, rows: [...add.rows, move] };

it.each([
  ["free", "apply", "propose", "propose"],
  ["ask", "propose", "propose", "propose"],
  ["say", "propose", "refuse", "propose"],
  ["me", "refuse", "refuse", "refuse"],
] as const)("decides for %s by source", (level, typed, first, model) => {
  for (const [from, expected] of [["typed", typed], ["first", first], ["model", model]] as const) {
    expect(decide(profile(level, "me"), add, from, now)).toBe(expected);
    expect(decide(profile("me", level), { ...add, rows: [move] }, from, now)).toBe(expected);
  }
});

it("uses the stricter rule for mixed proposals", () => {
  expect(decide(profile("free", "me"), mixed, "typed", now)).toBe("refuse");
  expect(decide(profile("say", "ask"), mixed, "first", now)).toBe("refuse");
  expect(decide(profile("ask", "free"), mixed, "typed", now)).toBe("propose");
});

it("requires a clock time on every row", () => {
  const partial = { ...add, rows: [...add.rows, { ...move, due: add.day }] };
  expect(decide(profile("free", "free"), partial, "typed", now)).toBe("propose");
});

it.each([
  ["Remind me to call Sam at 3pm", "2026-12-30T15:00", "apply"],
  ["Remind me to call Sam today at 9am", "2026-12-29T09:00", "propose"],
  ["Remind me to call Sam today at 16:40", "2026-12-29T16:40", "propose"],
  ["Add lunch 1 Dec 3pm", "2027-12-01T15:00", "apply"],
  ["Remind me at 5pm", "2026-12-29T17:00", "propose"],
])("decides %s in the afternoon", (ask, due, expected) => {
  const afternoon = new Date(2026, 11, 29, 16, 40);
  const proposal = proposeAdd(ask, true, afternoon, [], "mon");
  expect(proposal.rows[0]?.due).toBe(due);
  expect(decide(profile("free", "free"), proposal, "typed", afternoon)).toBe(expected);
});

it("asks when a reminder can no longer ring", () => {
  const late = { ...add, rows: [{ ...add.rows[0]!, due: "2026-12-29T10:10", reminder: 15 }] };
  expect(decide(profile("free", "free"), late, "typed", now)).toBe("propose");
});
