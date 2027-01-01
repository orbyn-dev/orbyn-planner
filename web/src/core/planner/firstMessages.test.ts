import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "./dayLedger";
import { firstMessages } from "./firstMessages";
import type { Occurrence } from "./occurrences";

const day = "2026-12-29";
const releaseId = "before:event:release:2026-12-29";

function release(id = "release"): Occurrence {
  const times = { start: day + "T17:30", end: day + "T18:00", allDay: false };
  return {
    ...times, date: day,
    event: {
      ...times, id, title: "Release check", calendarId: "work", place: "", notes: "", people: [],
      reminder: null, repeat: null, zone: null, overrideOf: null, readOnly: false,
      deletedAt: null, createdAt: day, updatedAt: day,
    },
  };
}

function row(taskId: string, due: string, state: LedgerRow["state"] = "open"): LedgerRow {
  return { taskId, title: taskId, projectId: null, doneAt: null, state, due };
}

type Input = Parameters<typeof firstMessages>[0];

function input(time = "16:40", date = day): Input {
  const rows = [
    row("contract types", date + "T18:00"), row("crew dashboard", date), row("snooze bug", date),
    row("later", date + "T18:01"), row("finished", date + "T17:00", "done"),
  ];
  return {
    now: new Date(date + "T" + time),
    profile: { paused: false, speak: "need", schedule: { morning: true, evening: true }, ran: {} },
    quiet: { enabled: false, from: "22:00", to: "07:00" },
    ledger: { day: date, rows, planned: 5, done: 1, left: 4, unplannedDone: [] },
    events: [release()],
    waiting: new Set(["crew dashboard", "finished"]),
  };
}

it("speaks before the release check", () => {
  for (const time of ["16:30", "16:40", "17:00"]) {
    expect(firstMessages(input(time))).toEqual([{
      id: releaseId, kind: "before", event: { title: "Release check", start: day + "T17:30" },
      taskIds: ["contract types", "crew dashboard"],
    }]);
  }
});

describe("stays quiet", () => {
  it.each(["paused", "never"] as const)("when %s", (setting) => {
    const args = input();
    if (setting === "paused") args.profile.paused = true;
    else args.profile.speak = "never";
    expect(firstMessages(args)).toEqual([]);
  });

  it.each([["16:00", "17:00"], ["16:00", "07:00"], ["22:00", "17:00"]])("during quiet hours %s to %s", (from, to) => {
    expect(firstMessages({ ...input(), quiet: { enabled: true, from, to } })).toEqual([]);
  });

  it.each([{ time: "16:29", minutes: 61 }, { time: "17:01", minutes: 29 }])("$minutes minutes before", ({ time }) => {
    expect(firstMessages(input(time))).toEqual([]);
  });

  it("for an all-day event", () => {
    expect(firstMessages({ ...input(), events: [{ ...release(), allDay: true }] })).toEqual([]);
  });

  it("without an eligible open task", () => {
    const args = input();
    args.ledger.rows = [row("snooze bug", day), row("crew dashboard", day, "moved")];
    expect(firstMessages(args)).toEqual([]);
  });

  it("for an occurrence already announced", () => {
    const args = input();
    args.profile.ran = { [releaseId]: day };
    expect(firstMessages(args)).toEqual([]);
  });

  it("for a third message of the day", () => {
    const args = input();
    args.profile.ran = { "before:a": day, "before:b": day };
    expect(firstMessages(args)).toEqual([]);
  });
});

it("counts distinct occurrences today across a single call", () => {
  const args = input();
  args.profile.ran = { "before:a": "2026-12-28", ["morning:" + day]: day };
  args.events = [release(), release(), release("second"), release("third")];
  expect(firstMessages(args).map(m => m.id)).toEqual([releaseId, "before:event:second:2026-12-29"]);
});

it("posts the evening review once", () => {
  const id = "evening:2026-12-29";
  expect(firstMessages(input("18:29"))).toEqual([]);
  for (const time of ["18:30", "18:31", "23:59"]) {
    const args = input(time);
    expect(firstMessages(args)).toEqual([{ id, kind: "evening" }]);
    args.profile.ran = { [id]: day };
    expect(firstMessages(args)).toEqual([]);
  }
  expect(firstMessages(input("00:00"))).toEqual([]);
});

it("does not catch up after the window", () => {
  expect(firstMessages(input("13:00"))).toEqual([]);
});

it("skips Saturday morning", () => {
  expect(firstMessages(input("08:30", "2027-01-02"))).toEqual([]);
});

it.each(["08:29", "08:30", "11:59", "12:00"])("checks the morning window at %s", (time) => {
  const expected = time === "08:30" || time === "11:59" ? [{ kind: "morning", id: "morning:2026-12-29" }] : [];
  expect(firstMessages(input(time))).toEqual(expected);
});

it.each([["08:30", "morning"], ["18:30", "evening"]] as const)("allows the schedule at %s with speak never", (time, kind) => {
  const args = input(time);
  args.profile.speak = "never";
  expect(firstMessages(args)).toEqual([{ kind, id: kind + ":" + day }]);
  args.profile.paused = true;
  expect(firstMessages(args)).toEqual([]);
  args.profile.paused = false;
  args.profile.schedule[kind] = false;
  expect(firstMessages(args)).toEqual([]);
});

it("a change of clocks does not move the local windows", () => {
  vi.stubEnv("TZ", "America/New_York");
  try {
    for (const date of ["2026-03-06", "2026-03-09"]) {
      expect(firstMessages(input("08:30", date))).toEqual([{ kind: "morning", id: "morning:" + date }]);
    }
    expect(firstMessages(input("18:29", "2026-03-08"))).toEqual([]);
    expect(firstMessages(input("18:30", "2026-03-08"))).toEqual([{ kind: "evening", id: "evening:2026-03-08" }]);
  } finally {
    vi.unstubAllEnvs();
  }
});

// Sydney goes forward at 02:00 on 4 October 2026 and back at 03:00 on 4 April 2027.
describe("on the days Sydney changes its clocks", () => {
  beforeAll(() => { vi.stubEnv("TZ", "Australia/Sydney"); });
  afterAll(() => { vi.unstubAllEnvs(); });

  function early(date: string, start: string, now: Date): Input {
    const args = input("00:00", date);
    args.now = now;
    args.ledger.rows = [row("contract types", date + "T" + start)];
    args.events = [{ ...release(), date, start: date + "T" + start, end: date + "T08:00" }];
    return args;
  }

  it("uses the real minutes before an event", () => {
    const at = (date: string, instant: string) => firstMessages(early(date, "03:30", new Date(instant))).length;
    // 01:40 is 50 minutes before 03:30, because 02:00 to 03:00 does not exist.
    expect(at("2026-10-04", "2026-10-03T15:40:00Z")).toBe(1);
    // 02:30 happens twice. Only the second one is an hour before 03:30.
    expect(at("2027-04-04", "2027-04-03T15:30:00Z")).toBe(0);
    expect(at("2027-04-04", "2027-04-03T16:30:00Z")).toBe(1);
  });

  it.each(["2026-10-04", "2027-04-04"])("keeps quiet hours and the evening window on %s", (date) => {
    const quiet = { enabled: true, from: "22:00", to: "07:00" };
    const before = (time: string) => firstMessages({ ...early(date, "07:30", new Date(date + "T" + time)), quiet }).length;
    expect(before("06:59")).toBe(0);
    expect(before("07:00")).toBe(1);
    const evening = (time: string) => firstMessages({ ...input(time, date), quiet }).map(m => m.id);
    expect(evening("18:29")).toEqual([]);
    expect(evening("18:30")).toEqual(["evening:" + date]);
    expect(evening("21:59")).toEqual(["evening:" + date]);
    expect(evening("22:00")).toEqual([]);
  });
});
