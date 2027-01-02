import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openToday } from "../../testing/openToday";
import { profileKey } from "../../state/assistantProfileStorage";
import { saveChat, useChats, type ChatMessage } from "../../state/assistantChats";
import { conversationsOf, findIn, firstText } from "../../state/conversations";
import { threadOf } from "../../state/assistantThread";
import { reference } from "./BroughtIn";
import { contextFor } from "./modelTurn";

const day = "2026-12-29";
const now = new Date(day + "T16:40");
const at = now.toISOString();
const key = profileKey(null);
const button = (name: string) => screen.getByRole("button", { name });
const log = () => screen.getByRole("log");
const input = () => screen.getByPlaceholderText("Message Orb, or @ to bring one in");
const first: ChatMessage = { id: "before:release", ask: "", from: "assistant", at,
  answer: { kind: "before", event: { title: "Release check", start: day + "T17:30" }, closed: false,
    rows: [{ taskId: "a", title: "Contract", state: "open", due: day + "T18:00", doneAt: null, projectId: null }] } };
const chat = { id: "c", name: "", createdAt: at, updatedAt: at, messages: [first] };

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem(key, JSON.stringify({ speak: "need" }));
});
afterEach(() => vi.unstubAllGlobals());

function scrollTo(top: number, size = { scrollHeight: 500, clientHeight: 100 }) {
  for (const key of ["scrollHeight", "clientHeight"] as const) {
    Object.defineProperty(log(), key, { configurable: true, get: () => size[key] });
  }
  log().scrollTop = top;
  fireEvent.scroll(log());
}

async function open(event = true, clock = () => now) {
  const store = await openToday(s => {
    s.addTask({ title: "Contract", due: day + "T18:00" });
    if (event) s.addEvent({ title: "Release check", start: day + "T17:30", end: day + "T18:00" });
  }, clock);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: "Orb, assistant" }));
  await screen.findByPlaceholderText("Message Orb, or @ to bring one in");
  return store;
}

it("an empty ask draws no bubble and is not sent to a model", async () => {
  const thread = threadOf([chat]);
  const groups = conversationsOf(thread);
  const context = JSON.parse(contextFor(thread, now, groups));
  expect(context.messages).toEqual([]);
  expect(context.broughtIn[0].messages).toEqual([]);
  expect(findIn(groups, "Contract")).toEqual(groups);
  expect(reference(groups[0]!, day)).toContain("Release check starts at 17:30");
  await saveChat(null, chat);
  await open(false);
  expect(within(log()).getByText(/Release check starts/)).toBeVisible();
  expect(log().querySelector(".ap-ask")).toBeNull();
});

it("offers Open task, Why now? and Not now", async () => {
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Why now?" }));
  expect(log()).toHaveTextContent("50 minutes are left");
  expect(log()).toHaveTextContent("Contract");
  expect(button("Open task")).toBeEnabled();
  fireEvent.click(button("Not now"));
  expect(await screen.findByText("OK. I won't bring this up again today.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Open task" })).toBeNull();
});

it("Turn these off stops only before-event messages", async () => {
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Why now?" }));
  fireEvent.click(button("Turn these off"));
  expect(JSON.parse(localStorage.getItem(key)!).speak).toBe("never");
  expect(log()).toHaveTextContent(/Messages before events are off/);
});

it("Review tomorrow instead proposes without saving", async () => {
  localStorage.setItem(key, JSON.stringify({ speak: "need", rules: { move: "free", remind: "free" } }));
  const store = await open();
  fireEvent.click(await screen.findByRole("button", { name: "Review tomorrow instead" }));
  expect(await within(log()).findByText("Wednesday 30 December")).toBeVisible();
  expect(button("Apply")).toBeEnabled();
  expect(store.getState().tasks[0]?.due).toBe(day + "T18:00");
});

it.each(["say", "me"])("hides Review tomorrow instead when moves are left to the person (%s)", async move => {
  localStorage.setItem(key, JSON.stringify({ speak: "need", rules: { move } }));
  await open();
  await screen.findByRole("button", { name: "Not now" });
  expect(screen.queryByRole("button", { name: "Review tomorrow instead" })).toBeNull();
});

it("pause and resume from the profile", async () => {
  let clock = now;
  await open(false, () => clock);
  fireEvent.click(button("About Orb"));
  fireEvent.click(button("Pause"));
  expect(screen.getByText("Paused")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Messages"), { target: { value: "never" } });
  fireEvent.click(button("Turn on Evening review"));
  clock = new Date(day + "T18:30");
  fireEvent(document, new Event("visibilitychange"));
  expect(JSON.parse(localStorage.getItem(key)!).ran).toEqual({});
  fireEvent.click(button("Resume"));
  expect(screen.getByText("Here")).toBeVisible();
  expect(await within(log()).findByText(/Your day: 1 planned/)).toBeVisible();
  expect(button("Pause")).toBeVisible();
});

it("keeps the draft, scroll position, focus and Undo when a message arrives", async () => {
  await open(false);
  fireEvent.click(button("Plan tomorrow and remind me"));
  fireEvent.click(await screen.findByRole("button", { name: "Apply" }));
  const undo = await screen.findByRole("button", { name: "Undo" });
  const view = renderHook(() => useChats(null));
  await waitFor(() => expect(view.result.current.chats[0]?.messages[0]?.answer).toMatchObject({ state: "saved" }));
  input().focus();
  fireEvent.change(input(), { target: { value: "Keep typing" } });
  scrollTo(71);
  await act(() => saveChat(null, { ...chat, messages: [{ ...first, at: new Date(+now + 1000).toISOString() }] }));
  await within(log()).findByText(/Release check starts/);
  expect(input()).toHaveFocus();
  expect(input()).toHaveValue("Keep typing");
  expect(log().scrollTop).toBe(71);
  expect(button("Undo")).toBe(undo);
});

it("follows a new message only from the end of the chat", async () => {
  await open(false);
  const size = { scrollHeight: 500, clientHeight: 100 };
  scrollTo(400, size);
  size.scrollHeight = 600;
  await act(() => saveChat(null, chat));
  await within(log()).findByText(/Release check starts/);
  expect(log().scrollTop).toBe(600);
});

it("keeps a found conversation and announces only the new message", async () => {
  const old = new Date("2026-12-28T11:00").toISOString();
  await saveChat(null, { ...chat, id: "old", createdAt: old, updatedAt: old, messages: [{ ...first, id: "before:old", at: old }] });
  await open(false);
  fireEvent.change(input(), { target: { value: "@release" } });
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Release check starts");
  fireEvent.keyDown(input(), { key: "Escape" });
  fireEvent.click(button("Find in this chat"));
  const field = screen.getByRole("textbox", { name: "Find in this chat" });
  fireEvent.change(field, { target: { value: "release" } });
  fireEvent.keyDown(field, { key: "Enter" });
  const mark = within(log()).getByText("Release", { selector: "mark" });
  log().scrollTop = 100;
  const notice = document.querySelector(".assistant [role=status][aria-live=polite]")!;
  expect(notice).toBeEmptyDOMElement();
  await act(() => saveChat(null, chat));
  await waitFor(() => expect(notice).toHaveTextContent("Release check starts"));
  expect(field).toHaveFocus();
  expect(mark).toBeVisible();
  expect(log().scrollTop).toBe(100);
});

it("keeps Apply when the morning window opens", async () => {
  localStorage.setItem(key, JSON.stringify({ schedule: { morning: true } }));
  let clock = new Date(day + "T08:29");
  await open(false, () => clock);
  fireEvent.click(button("Plan tomorrow and remind me"));
  const apply = await screen.findByRole("button", { name: "Apply" });
  clock = new Date(day + "T08:30");
  fireEvent(document, new Event("visibilitychange"));
  expect(JSON.parse(localStorage.getItem(key)!).ran).toBeUndefined();
  expect(button("Apply")).toBe(apply);
});

it("names the chat for the first question after an event message", async () => {
  await open();
  await screen.findByRole("button", { name: "Not now" });
  const view = renderHook(() => useChats(null));
  await waitFor(() => expect(view.result.current.chats[0]?.name).toBe(day));
  fireEvent.change(input(), { target: { value: "Review my day" } });
  fireEvent.keyDown(input(), { key: "Enter" });
  await waitFor(() => expect(view.result.current.chats[0]?.name).toBe("Review my day"));
});

it("describes the release check from the saved tasks", () => {
  if (first.answer?.kind !== "before") throw new Error("Expected a before-event message");
  const row = first.answer.rows[0]!;
  const rows = [{ ...row, title: "contract types" }, { ...row, taskId: "b", title: "crew dashboard", due: day }];
  expect(firstText({ ...first, answer: { ...first.answer, rows } })).toBe(
    "Release check starts at 17:30. Two things are still open before it: contract types, due 18:00, and crew dashboard, which is waiting for your review.");
});

it("does not read a time from an earlier day as today's", () => {
  if (first.answer?.kind !== "before") throw new Error("Expected a before-event message");
  const rows = [{ ...first.answer.rows[0]!, title: "call Sam", due: "2026-12-28T09:00" }];
  expect(firstText({ ...first, answer: { ...first.answer, rows } })).toBe(
    "Release check starts at 17:30. One thing is still open before it: call Sam, which is waiting for your review.");
});
