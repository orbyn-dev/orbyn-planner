import "fake-indexeddb/auto";
import { profileKey } from "../../state/assistantProfileStorage";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as account from "../../state/account";
import { deleteAllChats, useChats } from "../../state/assistantChats";
import { assistantShell, lateStatus } from "../../testing/assistantShell";
import { openToday, showToday } from "../../testing/openToday";
import { UNKNOWN_ANSWER } from "./answers";

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem(profileKey(null), "{}");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const prompt = "Message Orb, or @ to bring one in";
const question = "Which one matters most?";
const log = () => within(screen.getByRole("log"));
const input = () => screen.getByLabelText("Ask about your day");
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const go = (name: string) => fireEvent.click(name === "Assistant"
  ? within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: "Orb, assistant" })
  : screen.getByRole("link", { name }));
function enter(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.keyDown(input(), { key: "Enter" });
}
async function open(now?: () => Date) {
  const shell = assistantShell();
  const store = await openToday(undefined, now);
  go("Assistant");
  await screen.findByRole("log");
  await screen.findByPlaceholderText(prompt);
  await shell.connection();
  return { shell, store };
}

it("shows no model on the Assistant page", async () => {
  const { shell } = await open();
  expect(document.body.innerHTML).not.toContain("private-model");
  expect(screen.queryByRole("combobox")).toBeNull();
  for (const ask of [...UNKNOWN_ANSWER.prompts, "Add lunch", "Remind me to review"]) {
    enter(ask);
    await log().findByText(ask);
  }
  expect(shell.calls("assistant_send")).toHaveLength(0);
});

it("says to use the computer in a browser", async () => {
  await openToday();
  go("Assistant");
  await screen.findByRole("log");
  expect(log().getByText("To ask anything, use Planner on your computer. These four work here.")).toBeVisible();
  expect(screen.queryByText("Open settings")).toBeNull();
});

it("sends nothing before choosing a model and refreshes after settings changes", async () => {
  const shell = assistantShell(false);
  let connected = false;
  let saved = false;
  shell.invoke.mockImplementation(async (name) => {
    if (name === "assistant_status") return { connected, provider: saved ? "openai" : null, model: connected ? "m" : null };
    if (name === "assistant_connect") saved = true;
    if (name === "assistant_models" || name === "assistant_connect") return ["m"];
    if (name === "assistant_choose_model") connected = true;
    if (name === "assistant_disconnect") saved = connected = false;
    return null;
  });
  await openToday();
  go("Assistant");
  await screen.findByRole("log");
  const hint = "Connect a model to ask anything. These four work without one.";
  expect(log().getByText(hint)).toBeVisible();
  click("Open settings");
  fireEvent.change(await screen.findByLabelText("Provider"), { target: { value: "openai" } });
  fireEvent.change(screen.getByLabelText("API key"), { target: { value: "test" } });
  click("Save");
  await screen.findByText("Saved on this computer");
  click("Back to the main navigation");
  expect(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: "Orb, assistant" })).toHaveAttribute("aria-current", "page");
  await screen.findByText(hint);
  enter(question);
  await log().findByText(UNKNOWN_ANSWER.text);
  expect(shell.calls("assistant_send")).toHaveLength(0);
  click("Open settings");
  await screen.findByText("m");
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "m" } });
  await waitFor(() => expect(screen.getByLabelText("Model")).toHaveValue("m"));
  click("Back to the main navigation");
  await screen.findByPlaceholderText(prompt);
  await waitFor(() => expect(screen.queryByText(hint)).toBeNull());
  go("Settings");
  click("Assistant");
  fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  await screen.findByText("Choose");
  click("Back to the main navigation");
  await screen.findByText(hint);
});

async function openEarly() {
  const known = lateStatus();
  const shell = assistantShell(true, known.promise);
  await openToday();
  go("Assistant");
  await screen.findByPlaceholderText(prompt);
  return { shell, known };
}

it("a question sent before the connection is known waits for it", async () => {
  const { shell, known } = await openEarly();
  enter(question);
  await log().findByText(question);
  expect(log().queryByText(UNKNOWN_ANSWER.text)).toBeNull();
  expect(shell.calls("assistant_send")).toHaveLength(0);
  await act(async () => known.resolve({ provider: "anthropic", model: "m", connected: true }));
  expect(shell.calls("assistant_send").map(c => c.message)).toEqual([question]);
  act(() => shell.emit(0, { type: "text", delta: "The first." }));
  act(() => shell.emit(1, { type: "done" }));
  expect(await log().findByText("The first.")).toBeVisible();
  expect(log().getAllByText(question)).toHaveLength(1);
});

it.each(["fails", "says no model"])("answers without a model when the connection check %s", async (result) => {
  const { shell, known } = await openEarly();
  enter(question);
  await log().findByText(question);
  await act(async () => result === "fails" ? known.reject("Other") : known.resolve({ provider: null, model: null, connected: false }));
  expect(await log().findByText(UNKNOWN_ANSWER.text)).toBeVisible();
  enter("And now?");
  await log().findByText("And now?");
  await waitFor(() => expect(log().getAllByText(UNKNOWN_ANSWER.text)).toHaveLength(2));
  expect(shell.calls("assistant_send")).toHaveLength(0);
});

it("Stop ends the wait and nothing is sent later", async () => {
  const { shell, known } = await openEarly();
  enter(question);
  await log().findByText(question);
  click("Stop");
  await act(async () => known.resolve({ provider: "anthropic", model: "m", connected: true }));
  expect(await log().findByText("You stopped this answer.")).toBeVisible();
  expect(shell.calls("assistant_send")).toHaveLength(0);
});

it("starters and commands do not wait for the connection", async () => {
  await openEarly();
  for (const ask of [UNKNOWN_ANSWER.prompts[2], "/plan"]) enter(ask);
  // The starter buttons say the same words until the first question replaces them.
  const asked = { ignore: "button" };
  expect(await log().findByText(UNKNOWN_ANSWER.prompts[2], asked)).toBeVisible();
  expect(await log().findByText(UNKNOWN_ANSWER.prompts[1], asked)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
});

it("shows an answer as plain text", async () => {
  const { shell } = await open();
  enter(question);
  await log().findByText(question);
  const delta = "<img src=x> [a](https://example.com)";
  act(() => shell.emit(0, { type: "text", delta }));
  expect(log().getByText(delta)).toBeVisible();
  expect(screen.getByRole("log").querySelector("img,a")).toBeNull();
  expect(screen.getByRole("log")).toHaveAttribute("aria-live", "off");
  act(() => shell.emit(1, { type: "done" }));
  expect(await screen.findByText("Answer complete.")).toHaveAttribute("role", "status");
});

it("stop keeps what was written", async () => {
  const { shell } = await open();
  fireEvent.change(input(), { target: { value: question } });
  button("Send").focus();
  click("Send");
  expect(button("Stop")).toHaveFocus();
  await log().findByText(question);
  act(() => shell.emit(0, { type: "text", delta: "First" }));
  click("Stop");
  act(() => shell.emit(1, { type: "text", delta: "late" }));
  expect(shell.calls("assistant_stop")).toEqual([{ turn: shell.calls("assistant_send")[0]!.turn }]);
  await log().findByText("You stopped this answer.");
  expect(log().getByText("First")).toBeVisible();
  expect(input()).toHaveFocus();
});

it("sends the visible answer even on an immediate follow-up", async () => {
  const { shell } = await open();
  enter(question);
  await log().findByText(question);
  act(() => shell.emit(0, { type: "text", delta: "First" }));
  act(() => shell.emit(1, { type: "done" }));
  enter("Why?");
  expect(shell.calls("assistant_send")[1]!.context).toContain("First");
});

it("keeps an oversized message in the box", async () => {
  const { shell } = await open();
  const text = "界".repeat(10923);
  enter(text);
  expect(input()).toHaveValue(text);
  expect(screen.getByText(/32 KiB/)).toBeVisible();
  expect(shell.calls("assistant_send")).toHaveLength(0);
});

it("keeps a refused second question", async () => {
  const { shell } = await open();
  shell.invoke.mockRejectedValueOnce("Other");
  enter(question);
  await log().findByText("Another answer is in progress. Try again when it finishes.");
  expect(log().getByText(question)).toBeVisible();
  expect(button("Try again")).toBeEnabled();
});

it.each([
  ["keeps the message when the key is refused, and tries again", "Key", "Anthropic refused the key. Check the key, then try again.", true],
  ["says a limit was reached", "Limit", "Anthropic says you have reached a limit. Try again later.", false],
  ["says the provider could not be reached", "Offline", "Couldn’t reach Anthropic.", false],
  ["says the model is not available", "Model", "This model is not available. Choose another in Settings.", true],
  ["says the key could not be read on this computer", "Store", "Couldn’t read the key on this computer.", true],
  ["says the provider couldn't answer", "Other", "Anthropic couldn’t answer.", false],
] as const)("%s", async (_, reason, text, settings) => {
  const { shell } = await open();
  enter(question);
  await log().findByText(question);
  act(() => shell.emit(0, { type: "failed", reason }));
  await log().findByText(text);
  expect(!!log().queryByText("Open settings")).toBe(settings);
  click("Try again");
  const sends = shell.calls("assistant_send");
  expect(sends.map(s => s.message)).toEqual([question, question]);
  expect(sends[0]!.turn).not.toEqual(sends[1]!.turn);
  act(() => shell.emit(0, { type: "text", delta: "late" }, 0));
  act(() => shell.emit(0, { type: "text", delta: "Answer" }));
  act(() => shell.emit(1, { type: "done" }));
  await log().findByText("Answer");
  expect(log().getAllByText(question)).toHaveLength(1);
});

it("asks again today when a question from an earlier day is tried again", async () => {
  let now = new Date(2026, 11, 29, 16, 40);
  const { shell, store } = await open(() => now);
  enter(question);
  await log().findByText(question);
  act(() => shell.emit(0, { type: "failed", reason: "Limit" }));
  await log().findByRole("button", { name: "Try again" });
  cleanup();
  now = new Date(2026, 11, 30, 9);
  showToday(store, () => now);
  go("Assistant");
  await screen.findByPlaceholderText(prompt);
  await shell.connection();
  fireEvent.click(await log().findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(log().getAllByText(question)).toHaveLength(2));
  expect(log().getByRole("heading", { name: "Today 09:00" })).toBeVisible();
});

it.each(["account switch", "sign-out", "leave"])(
  "an answer never lands in another chat after %s", async action => {
    for (const id of ["first", "second"]) localStorage.setItem(profileKey(id), "{}");
    const owner = vi.spyOn(account, "usePlannerAccountId").mockReturnValue("first");
    const { shell, store } = await open();
    enter(question);
    await log().findByText(question);
    expect(JSON.stringify(shell.calls("assistant_send"))).not.toContain("other-marker");
    act(() => shell.emit(0, { type: "text", delta: "Partial" }));
    if (action === "leave") cleanup();
    else {
      owner.mockReturnValue(action === "sign-out" ? null : "second");
      act(() => { store.addTask({ title: "Refresh", due: "2026-11-07" }); });
    }
    await waitFor(() => expect(shell.calls("assistant_stop")).toHaveLength(1));
    act(() => shell.emit(1, { type: "text", delta: "late" }));
    act(() => shell.emit(2, { type: "done" }));
    if (action === "leave") {
      showToday(store);
      go("Assistant");
      await logAfterReload();
    } else await waitFor(() => expect(log().queryByText(question)).toBeNull());
    const { result } = renderHook(() => useChats("first"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(JSON.stringify(result.current.chats)).not.toContain("late");
  });

async function logAfterReload() {
  await screen.findByRole("log");
  await log().findByText("You stopped this answer.");
  expect(log().getByText("Partial")).toBeVisible();
  expect(screen.queryByText("Stop")).toBeNull();
}

it("deleting history during an answer does not bring it back", async () => {
  const { shell } = await open();
  enter(question);
  await log().findByText(question);
  act(() => shell.emit(0, { type: "text", delta: "Partial" }));
  await act(() => deleteAllChats(null));
  await waitFor(() => expect(shell.calls("assistant_stop")).toHaveLength(1));
  act(() => shell.emit(1, { type: "done" }));
  await waitFor(() => expect(log().queryByText(question)).toBeNull());
  enter("After clear");
  await log().findByText("After clear");
  expect(shell.calls("assistant_send")[1]!.context).not.toContain(question);
  const { result } = renderHook(() => useChats(null));
  await waitFor(() => expect(result.current.chats).toHaveLength(1));
  expect(result.current.chats[0]?.messages.map(m => m.ask)).toEqual(["After clear"]);
});

it("shows read steps and saves a model proposal only on Apply", async () => {
  const { shell, store } = await open();
  const day = "2026-11-07";
  act(() => { store.addTask({ title: "Call", due: day }); });
  const task = store.getState().tasks[0]!;
  enter(question);
  await log().findByText(question);
  act(() => shell.emit(0, { type: "tool", name: "read_day", callId: "a", arguments: { day } }));
  expect(log().getByText("Read today’s tasks and calendar")).toBeVisible();
  const due = day + "T16:00";
  act(() => shell.emit(1, { type: "tool", name: "propose_plan", callId: "b",
    arguments: { day, rows: [{ taskId: task.id, due, reminder: 15 }] } }));
  act(() => shell.emit(2, { type: "done" }));
  await log().findByText("Apply");
  expect(store.getState().tasks[0]!.due).toBe(day);
  click("Apply");
  expect(store.getState().tasks[0]!.due).toBe(due);
});
