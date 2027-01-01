import "fake-indexeddb/auto";
import { useAssistantProfile } from "../../state/assistantProfile";
import { profileKey } from "../../state/assistantProfileStorage";
import { IDBFactory } from "fake-indexeddb";
import { act, fireEvent, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { engineeringKey } from "../../state/engineeringStorage";
import { openToday } from "../../testing/openToday";

const now = new Date(2026, 11, 29, 16, 40);
const at = new Date(2026, 11, 29, 16, 5).toISOString();
const activity = () => screen.getByRole("button", { name: /^Activity/ });

function engineering(offline = false) {
  const snapshot = { version: 1, generated_at: at, truncated: false, projects: [{ id: "p", name: "Planner" }],
    items: ["needs_you", "failed", "running"].map(state => ({
      key: "thread:" + state, project_id: "p", kind: "thread", title: "Work " + state, state,
      number: null, url: null, updated_at: at, merged_at: null,
    })) };
  localStorage.setItem(engineeringKey(null), JSON.stringify({ scope: "local", owners: {}, snapshot,
    links: { projects: { p: "project" }, items: {}, applied: [] } }));
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn(async command => {
    if (command !== "engineering_snapshot") return false;
    if (offline) throw "offline";
    return snapshot;
  }) });
}

async function open() {
  let clock = new Date(2026, 11, 28, 16, 40);
  await openToday(store => {
    for (let i = 0; i < 8; i++) store.addTask({ title: "Task " + i, due: "2026-12-29" });
    clock = now;
    for (const task of store.getState().tasks.slice(3)) store.setDone(task.id, true);
  }, () => clock);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: /^Orb, assistant/ }));
  await screen.findByText("5 of 8 done · 3 left", {}, { timeout: 4000 });
}

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem(profileKey(null), "{}");
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("the Activity tab shows how many need you", async () => {
  engineering();
  await open();
  expect(screen.getByText("Needs you")).toBeVisible();
  const { result } = renderHook(useAssistantProfile);
  act(() => result.current.change({ paused: true }));
  expect(screen.getByText("Paused")).toBeVisible();
  act(() => result.current.change({ paused: false }));
  expect(within(activity()).getByText("2")).toHaveClass("ap-activity-count");
  expect(activity()).toHaveAccessibleName("Activity 2 waiting for you");
  fireEvent.click(activity());
  for (const state of ["needs_you", "failed", "running"]) expect(screen.getByText("Work " + state)).toBeVisible();
  expect(screen.getByText("Thread · Waiting for your review")).toHaveClass("ap-warning");
  expect(screen.getByText("Thread · Failed")).toHaveClass("red-text");
  expect(screen.getByText("Planner · Thread")).toBeVisible();
  expect(screen.getByRole("heading", { name: /In progress/ })).toBeVisible();
  expect(screen.queryByText(/Last known/)).toBeNull();
});

it("shows the last known time when Engineering is closed", async () => {
  engineering(true);
  await open();
  fireEvent.click(activity());
  expect(await screen.findByText(/Engineering is closed. Last known 16:05/)).toBeVisible();
  expect(screen.getByText("Work running")).toBeVisible();
});

it("says where Engineering works", async () => {
  await open();
  expect(activity()).toHaveTextContent(/^Activity$/);
  fireEvent.click(activity());
  expect(screen.getByText("Open Planner on your computer to link Engineering")).toBeVisible();
});

it("the Today tab keeps its counts", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Plan tomorrow and remind me" }));
  await within(screen.getByRole("log")).findByText("Not saved");
  fireEvent.click(activity());
  fireEvent.click(screen.getByRole("button", { name: "Today", pressed: false }));
  expect(screen.getByText("5 of 8 done · 3 left")).toBeVisible();
  expect(within(screen.getByRole("complementary", { name: "Today" })).getByText("Not saved")).toBeVisible();
});
