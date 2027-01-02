import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as planners from "../../src/data/local/planners";
import { createRoot, type Root } from "react-dom/client";
import { progressFor, progressReply } from "../../src/core/planner/progressView";
import { parseSnapshot, unplannedWork } from "../../src/core/planner/engineeringWork";
import { parse } from "../../src/data/local/dayRecords";
import { decode } from "../../src/state/engineeringStorage";
import { mountMatch, seededStore } from "./mount";
import { PROGRESS_NOW, progressData } from "./progress";

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  localStorage.clear();
  document.body.replaceChildren();
});
async function open(engineering?: string) {
  const host = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    root = createRoot(host);
    await mountMatch(root, { scenario: "progress", route: "/progress", theme: "light", engineering });
  });
  await screen.findByRole("heading", { name: "Progress" });
}

describe("the progress sample", () => {
  it("is valid in the stored shapes and adds up", async () => {
    const store = await seededStore("progress");
    const { days, engineering } = progressData(store);
    expect(parse(JSON.stringify(days))).toEqual(days);
    const connection = decode(JSON.stringify(engineering))!;
    expect(connection.snapshot).toEqual(parseSnapshot(engineering.snapshot));
    expect(unplannedWork(connection.links, connection.snapshot, "2026-12-29").filter((i) => i.state === "merged").map((i) => i.title))
      .toEqual(expect.arrayContaining(["Fix flaky pairing test", "Bump Tauri"]));
    const reply = progressReply(progressFor(days, store.getState().tasks, store.getState().lists.map((l) => l.id), new Date(PROGRESS_NOW)), []);
    expect(reply.today).toMatchObject({ planned: 8, done: 5, left: 3 });
    expect(reply.week.map((d) => `${d.day.slice(8)} ${d.done}/${d.planned}`))
      .toEqual(["29 5/8", "28 5/8", "27 1/1", "26 2/3", "25 0/0", "24 4/4", "23 6/7"]);
  });

  it("opens on the real page, live and with Engineering closed", async () => {
    await open();
    for (const name of ["8 Planned", "5 Done", "3 Left"]) expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    expect(screen.getByText("Bump Tauri")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(screen.getByRole("heading", { name: "31 Planned" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "23 Done" })).toBeInTheDocument();
  }, 30_000);

  it("shows the last known time when Engineering is closed", async () => {
    await open("closed");
    expect(await screen.findByText("Engineering is closed. Last known 16:40.")).toBeInTheDocument();
  }, 30_000);
});

it("never opens this address's own device planner", async () => {
  const opened = vi.spyOn(planners, "plannerFor");
  const mount = (scenario: "progress" | "today", more: object) =>
    mountMatch(createRoot(document.createElement("div")), { scenario, route: "/progress", theme: "light", ...more });
  await expect(mount("progress", { deviceData: "progress" })).rejects.toThrow("only in memory");
  await expect(mount("progress", { deviceData: "device-offer" })).rejects.toThrow("only in memory");
  await expect(mount("today", { deviceData: "progress" })).rejects.toThrow("only in memory");
  await expect(mount("progress", { account: false })).rejects.toThrow("only in memory");
  expect(opened).not.toHaveBeenCalled();
  expect(localStorage.getItem("orbyn-planner.day-plan.local")).toBeNull();
});
