import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openToday } from "../../testing/openToday";
import { profileKey } from "../../state/assistantProfileStorage";
import { saveChat, type ChatMessage } from "../../state/assistantChats";
import { conversationsOf, findIn } from "../../state/conversations";
import { threadOf } from "../../state/assistantThread";
import { reference } from "./BroughtIn";
import { contextFor } from "./modelTurn";

const day = "2026-12-29";
const now = new Date(day + "T16:40");
const at = now.toISOString();
const first: ChatMessage = { id: "before:release", ask: "", from: "assistant", at,
  answer: { kind: "before", event: { title: "Release check", start: day + "T17:30" }, closed: false,
    rows: [{ taskId: "a", title: "Contract", state: "open", due: day + "T18:00", doneAt: null, projectId: null }] } };
const chat = { id: "c", name: "", createdAt: at, updatedAt: at, messages: [first] };

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem(profileKey(null), "{}");
});
afterEach(() => vi.unstubAllGlobals());

it("an empty ask draws no bubble and is not sent to a model", async () => {
  const thread = threadOf([chat]);
  const groups = conversationsOf(thread);
  const context = JSON.parse(contextFor(thread, now, groups));
  expect(context.messages).toEqual([]);
  expect(context.broughtIn[0].messages).toEqual([]);
  expect(findIn(groups, "Contract")).toEqual(groups);
  expect(reference(groups[0]!, day)).toContain("Release check starts at 17:30");
  await saveChat(null, chat);
  await openToday(undefined, now);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("link", { name: "Orb, assistant" }));
  const log = await screen.findByRole("log");
  expect(within(log).getByRole("heading", { name: "Today 16:40" })).toBeVisible();
  expect(log.querySelector(".ap-ask")).toBeNull();
});
