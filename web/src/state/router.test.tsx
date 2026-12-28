import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider, useRouter } from "./router";

function Navigation() {
  const router = useRouter();
  return <><output aria-label="Current path">{router.path}</output>
    <button onClick={() => router.navigate("/tasks")}>Tasks</button>
    <button onClick={() => router.navigate("/calendar")}>Calendar</button>
    <button onClick={() => router.navigate("/projects")}>Projects</button>
    <button disabled={!router.canGoBack} onClick={router.back}>Back</button>
    <button disabled={!router.canGoForward} onClick={router.forward}>Forward</button>
    <button disabled={!router.canGoBack} onClick={() => { router.back(); router.back(); }}>Back twice</button>
  </>;
}
const mount = () => render(<RouterProvider><Navigation /></RouterProvider>);
const pathIs = (path: string) => waitFor(() => expect(screen.getByRole("status", { name: "Current path" })).toHaveTextContent(path));
beforeEach(() => { window.history.replaceState(null, "", "/today"); });
afterEach(() => { vi.restoreAllMocks(); });

describe("owned in-app navigation history", () => {
  it("traverses real entries and trims forward history after a new destination", async () => {
    mount();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    await userEvent.click(screen.getByRole("button", { name: "Calendar" }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await pathIs("/tasks");
    await userEvent.click(screen.getByRole("button", { name: "Forward" }));
    await pathIs("/calendar");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await pathIs("/tasks");
    await userEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(window.location.pathname).toBe("/projects");
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
  });

  it("preserves existing object state when marking the initial app entry", async () => {
    window.history.replaceState({ consumer: { value: 7 } }, "", "/today");
    mount();
    expect(window.history.state.consumer).toEqual({ value: 7 });
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await pathIs("/today");
    expect(window.history.state.consumer).toEqual({ value: 7 });
  });

  it("does not overwrite primitive history state or traverse into an unowned entry", async () => {
    window.history.replaceState("external-state", "", "/today");
    mount();
    expect(window.history.state).toBe("external-state");
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Calendar" }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await pathIs("/tasks");
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("guards repeated traversal synchronously until popstate resolves", async () => {
    mount();
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    const back = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    await userEvent.click(screen.getByRole("button", { name: "Back twice" }));
    expect(back).toHaveBeenCalledOnce();
    expect(back).toHaveBeenCalledWith(-1);
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
  });

  it("resets the traversable boundary after an unknown or replaced history entry", async () => {
    mount();
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    act(() => {
      window.history.pushState({ otherOwner: true }, "", "/lists");
      window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
    });
    await pathIs("/lists");
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
    expect(window.history.state.otherOwner).toBe(true);
  });

  it("does not create another entry for the current destination", async () => {
    mount();
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    const push = vi.spyOn(window.history, "pushState");
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(push).not.toHaveBeenCalled();
  });
});

describe("recent pages", () => {
  it("tracks signed jumps, browser buttons and a new branch", async () => {
    const { result } = renderHook(useRouter, { wrapper: RouterProvider });
    act(() => {
      result.current.navigate("/tasks?filter=open#first");
      result.current.navigate("/calendar");
      result.current.navigate("/projects");
    });
    expect(result.current.backEntries).toEqual([
      { path: "/calendar", steps: -1 }, { path: "/tasks", steps: -2 }, { path: "/today", steps: -3 },
    ]);
    act(() => result.current.go(-2));
    expect(result.current.backEntries).toEqual([]);
    await waitFor(() => expect(result.current.path).toBe("/tasks"));
    expect(window.location.hash).toBe("#first");
    expect(result.current.forwardEntries).toEqual([{ path: "/calendar", steps: 1 }, { path: "/projects", steps: 2 }]);
    act(() => result.current.go(2));
    await waitFor(() => expect(result.current.path).toBe("/projects"));
    window.history.back();
    await waitFor(() => expect(result.current.forwardEntries).toEqual([{ path: "/projects", steps: 1 }]));
    window.history.forward();
    await waitFor(() => expect(result.current.forwardEntries).toEqual([]));
    act(() => result.current.back());
    await waitFor(() => expect(result.current.path).toBe("/calendar"));
    act(() => result.current.navigate("/lists"));
    expect(result.current.forwardEntries).toEqual([]);
    expect(result.current.backEntries[0]).toEqual({ path: "/calendar", steps: -1 });
  });

  it("limits each menu to the nearest ten without shrinking history", async () => {
    const { result } = renderHook(useRouter, { wrapper: RouterProvider });
    act(() => {
      for (let i = 1; i <= 11; i++) result.current.navigate(`/projects/${i}`);
    });
    expect(result.current.backEntries).toHaveLength(10);
    expect(result.current.backEntries[9]).toEqual({ path: "/projects/1", steps: -10 });
    act(() => result.current.go(-11));
    await waitFor(() => expect(result.current.path).toBe("/today"));
    expect(result.current.forwardEntries).toHaveLength(10);
    expect(result.current.forwardEntries[9]).toEqual({ path: "/projects/10", steps: 10 });
  });

  it("rejects invalid jumps and resets on replacement or remount", () => {
    const { result, unmount } = renderHook(useRouter, { wrapper: RouterProvider });
    const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    act(() => {
      result.current.navigate("/tasks");
      for (const steps of [0, -0.5, -2, 1]) result.current.go(steps);
      window.history.replaceState(window.history.state, "", "/lists");
      result.current.go(-1);
    });
    expect(go).not.toHaveBeenCalled();
    expect(result.current.path).toBe("/lists");
    expect(result.current.backEntries).toEqual([]);
    act(() => result.current.navigate("/settings"));
    unmount();
    const fresh = renderHook(useRouter, { wrapper: RouterProvider });
    expect(fresh.result.current.backEntries).toEqual([]);
    expect(fresh.result.current.forwardEntries).toEqual([]);
  });
});
