import { describe, expect, it } from "vitest";
import { readIntent } from "./index";

const now = new Date(2026, 11, 29, 16, 40);

describe("readIntent", () => {
  it("reads three phrasings of each kind of request", () => {
    const cases = [
      ["What should I finish before 6?", { kind: "focus", before: "18:00" }],
      ["FOCUS before 5:30 pm", { kind: "focus", before: "17:30" }],
      ["What should I focus on?", { kind: "focus", before: null }],
      ["Plan tomorrow and remind me", { kind: "plan", day: "2026-12-30" }],
      ["Please plan today", { kind: "plan", day: "2026-12-29" }],
      ["PLAN next week", { kind: "plan", day: "2027-01-04" }],
      ["Review my day", { kind: "review" }],
      ["Please review my plan", { kind: "review" }],
      ["REVIEW today", { kind: "review" }],
      ["How am I doing?", { kind: "progress" }],
      ["Show my progress", { kind: "progress" }],
      ["Today's PROGRESS?", { kind: "progress" }],
      ["preview", { kind: "unknown" }],
      ["planet", { kind: "unknown" }],
      ["address", { kind: "unknown" }],
    ] as const;
    for (const [text, expected] of cases) {
      expect(readIntent(text, now, "mon"), text).toEqual(expected);
    }
    for (const text of ["Remind me to review the budget at 3pm", "Remind me to plan the trip", "Please remind me to finish"]) {
      expect(readIntent(text, now, "mon")).toEqual({ kind: "add", text, remind: true });
    }
    const text = "ADD review notes #Home !high";
    expect(readIntent(text, now, "mon")).toEqual({ kind: "add", text, remind: false });
  });

  it("answers unknown for a question it has no rule for", () => {
    expect(readIntent("what's the weather", now, "mon")).toEqual({ kind: "unknown" });
  });

  it("reads before 6 as 18:00", () => {
    const ask = "What should I finish before 6?";
    expect(readIntent(ask, now, "mon")).toEqual({ kind: "focus", before: "18:00" });
    expect(readIntent(ask, new Date(2026, 11, 29, 19), "mon")).toEqual({ kind: "focus", before: "06:00" });
  });

  it.each([
    ["5:30", 16, 40, "17:30"],
    ["5:30", 17, 29, "17:30"],
    ["5:30", 17, 30, "05:30"],
    ["5:30", 4, 0, "05:30"],
    ["12", 10, 0, "12:00"],
    ["12", 13, 0, "00:00"],
    ["12:15", 11, 0, "12:15"],
    ["17:30", 9, 0, "17:30"],
    ["6am", 16, 40, "06:00"],
    ["25", 9, 0, null],
  ])("reads before %s at %i:%i as the next one", (time, hour, minute, before) => {
    expect(readIntent(`What should I finish before ${time}?`, new Date(2026, 11, 29, hour, minute), "mon")).toEqual({ kind: "focus", before });
  });
});
