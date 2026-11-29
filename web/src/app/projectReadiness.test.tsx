import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { App } from "./App";

it("keeps project detail behind full readiness even when project metadata is covered", async () => {
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  const project = store.addProject({ name: "Covered project", colour: "c1" });
  await store.flush();
  window.history.replaceState(null, "", `/projects/${project.id}`);
  // Load the actual route first so a lazy-module placeholder cannot satisfy the guard assertion.
  const ready = render(<App store={store} />);
  expect(await screen.findByRole("heading", { name: project.name })).toBeInTheDocument();
  ready.unmount();
  const full = store.getState();
  const partial = { ...full, ready: false, coverage: { phase: "partial" as const, metadata: true, openTasks: true, taskRecords: "partial" as const, eventRecords: "partial" as const, outbox: "loading" as const } };
  const loading = Object.assign(Object.create(store) as LocalStore, { getState: () => partial });
  const view = render(<App store={loading} />);
  await act(async () => {});
  expect(screen.getByText("Loading page…")).toHaveAttribute("role", "status");
  expect(screen.queryByRole("heading", { name: project.name })).not.toBeInTheDocument();
  view.unmount();
  store.close();
});
