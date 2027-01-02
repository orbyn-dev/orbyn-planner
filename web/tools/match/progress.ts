// DEVELOPMENT AND TESTS ONLY (see fixture.ts). Tue 29 Dec 2026, 16:40: a day with 8 planned, 5 done and 3 left, two pull requests merged
// outside the plan, the six days before it, and an Engineering snapshot. All of it is made up.
import type { DayRecord } from "../../src/core/planner/dayLedger";
import type { ListColour, PlannerStore } from "../../src/core/planner/types";

// Local times, so the page reads the same in every time zone.
const at = (date: number, time = "09:00") => new Date(`2026-12-${date}T${time}:00`).toISOString();
export const PROGRESS_NOW = at(29, "16:40");

const ENGINEERING = "Orbyn Engineering";
const PLANNER = "Orbyn Planner";
const ENGINE = "Orbyn Engine";
const PERSONAL = "Personal";
const PROJECTS: [string, ListColour][] = [[ENGINEERING, "c1"], [PLANNER, "c2"], [ENGINE, "c3"], [PERSONAL, "c4"]];
export const PROGRESS_PROJECTS = PROJECTS.map(([name]) => name);
const REPOS: Record<string, string> = { [ENGINEERING]: "orbyn-engineering", [PLANNER]: "orbyn-planner", [ENGINE]: "orbyn-engine" };

interface Sample { title: string; project: string; done?: string; time?: string; work?: { number?: number; state: string } }

const TODAY: Sample[] = [
  { title: "Call the accountant", project: PERSONAL, done: "09:30" },
  { title: "Fix sync retry", project: ENGINEERING, done: "10:12", work: { number: 4301, state: "merged" } },
  { title: "Clean up worktree report", project: ENGINEERING, done: "11:40", work: { number: 4305, state: "merged" } },
  { title: "Trim settings copy", project: ENGINEERING, done: "14:05", work: { number: 4308, state: "merged" } },
  { title: "Today project cards", project: PLANNER, done: "15:20", work: { number: 251, state: "merged" } },
  { title: "Review crew dashboard", project: ENGINEERING, work: { number: 4312, state: "needs_you" } },
  { title: "Reminder snooze bug", project: PLANNER, work: { state: "running" } },
  { title: "Update contract types", project: ENGINE, time: "18:00" },
];
const UNPLANNED: Sample[] = [
  { title: "Fix flaky pairing test", project: ENGINEERING, done: "13:15", work: { number: 4310, state: "merged" } },
  { title: "Bump Tauri", project: PLANNER, done: "15:50", work: { number: 253, state: "merged" } },
];

/** The days before. `carried` was planned that day and not finished, so it is planned again on a later one. */
const BEFORE: { date: number; done: [string, string][]; carried?: string[] }[] = [
  { date: 23, done: [["Draft the release notes", ENGINEERING], ["Fix the tray icon", PLANNER], ["Sort the label colours", PLANNER],
    ["Trim the sync log", ENGINE], ["Answer the beta survey", ENGINEERING], ["Order the desk lamp", PERSONAL]], carried: ["Write the pairing guide"] },
  { date: 24, done: [["Write the pairing guide", ENGINEERING], ["Merge the focus ring fix", PLANNER], ["Wrap the last presents", PERSONAL], ["Tag the 0.9 build", ENGINE]] },
  { date: 25, done: [] },
  { date: 26, done: [["Clear the crash reports", ENGINEERING], ["Water the plants", PERSONAL]], carried: ["Plan the January sprint"] },
  { date: 27, done: [["Plan the January sprint", ENGINEERING]] },
  { date: 28, done: [["Split the settings page", ENGINEERING], ["Check the restore path", ENGINE], ["Shorten the empty states", PLANNER],
    ["Renew the domain", PERSONAL], ["Reply to the beta testers", ENGINEERING]], carried: ["Review crew dashboard", "Reminder snooze bug", "Update contract types"] },
];

export function seedProgress(store: PlannerStore): void {
  const project = new Map(PROJECTS.map(([name, colour]) => [name, store.addProject({ name, colour }).id]));
  const add = (title: string, name: string, due: string, completedAt?: string) => {
    const task = store.addTask({ title, due, projectId: project.get(name) });
    if (!completedAt) return;
    store.setDone(task.id, true);
    store.updateTask(task.id, { completedAt });
  };
  for (const { date, done } of BEFORE) {
    done.forEach(([title, name], i) => add(title, name, `2026-12-${date}`, at(date, `${String(10 + i)}:20`)));
  }
  for (const { title, project: name, done, time } of TODAY) add(title, name, `2026-12-29${time ? "T" + time : ""}`, done && at(29, done));
  const calendarId = store.getState().calendars[0]!.id;
  store.addEvent({ title: "Design review", calendarId, start: "2026-12-29T11:00", end: "2026-12-29T11:30" });
  store.addEvent({ title: "Release check", calendarId, start: "2026-12-29T17:30", end: "2026-12-29T18:00" });
}

/** What the page reads besides the planner database, in the stored shapes, with the ids the seeded store gave. */
export function progressData(store: PlannerStore) {
  const { tasks, projects } = store.getState();
  const taskOf = (title: string) => tasks.find((t) => t.title === title)!;
  const record = (date: number, titles: string[], done?: number): DayRecord => ({
    day: `2026-12-${date}`,
    items: titles.map(taskOf).map((t) => ({ taskId: t.id, title: t.title, projectId: t.projectId, listId: t.listId, addedAt: at(date, "08:30") })),
    ...(done === undefined ? { closed: null } : { counted: titles.slice(0, done).map((t) => taskOf(t).id), closed: { planned: titles.length, done } }),
  });
  const days = [record(29, TODAY.map((t) => t.title)),
    ...BEFORE.map(({ date, done, carried = [] }) => record(date, [...done.map(([title]) => title), ...carried], done.length)).reverse()];

  const keyOf = ({ title, project, work }: Sample) => work!.number
    ? `pull:${REPOS[project]}#${work!.number}` : `thread:${title.toLowerCase().replaceAll(" ", "-")}`;
  const linked = TODAY.filter((t) => t.work);
  const snapshot = {
    version: 1,
    generated_at: PROGRESS_NOW,
    truncated: false,
    projects: [...Object.values(REPOS), "orbyn-designs", "orbyn-notes"].map((name) => ({ id: name, name })),
    items: [...linked, ...UNPLANNED].map((sample) => ({
      key: keyOf(sample), project_id: REPOS[sample.project]!, kind: sample.work!.number ? "pull" : "thread", title: sample.title,
      state: sample.work!.state, number: sample.work!.number ?? null,
      url: sample.work!.number ? `https://example.test/${REPOS[sample.project]}/pull/${sample.work!.number}` : null,
      updated_at: at(29, sample.done ?? "16:20"), merged_at: sample.done ? at(29, sample.done) : null,
    })),
  };
  const engineering = {
    scope: "match-engineering",
    snapshot,
    links: {
      projects: Object.fromEntries(Object.entries(REPOS).map(([name, id]) => [id, projects.find((p) => p.name === name)!.id])),
      items: Object.fromEntries(linked.map((t) => [keyOf(t), taskOf(t.title).id])),
      applied: linked.filter((t) => t.done).map(keyOf),
    },
    owners: Object.fromEntries(linked.map((t) => [keyOf(t), REPOS[t.project]!])),
    receipts: {},
  };
  return { days, engineering };
}
