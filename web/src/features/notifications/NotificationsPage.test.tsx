import { cleanup, render, screen, within } from "@testing-library/react";
import { firstRunDoneForTests } from "../../test-setup";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeSettingsTarget } from "../../state/settingsTarget";
import type { ProtectionReport } from "../../state/services/flows";
import type { Task } from "../../core/planner/types";
import { NotificationsPage } from "./NotificationsPage";
import { NotificationsProvider, dueWords, useNotifications } from "../../state/notifications";

const read = vi.fn<() => Promise<ProtectionReport>>();
const navigate = vi.fn();
const openTask = vi.fn();
let tasks: Task[] = [];
const NOW = new Date(2026, 10, 7, 12, 30);
vi.mock("../../state/services/flows", () => ({ readProtection: () => read() }));
vi.mock("../../state/router", () => ({ useRouter: () => ({ path: "/notifications", navigate }) }));
vi.mock("../../ui/product/UiProvider", () => ({ useUi: () => ({ openTask }) }));
vi.mock("../../state/clock", () => ({ useNow: () => NOW }));
vi.mock("../../state/store", () => ({ usePlanner: () => ({ tasks }), usePlannerSelector: (select: (s: { tasks: Task[] }) => unknown) => select({ tasks }) }));
const auth = vi.hoisted(() => ({ services: {}, session: { accountId: "acct-1", deviceState: "trusted", deviceId: "d1" } as { accountId: string; deviceState: string; deviceId: string } }));
vi.mock("../../state/account", () => ({ useAuth: () => auth }));

const at = Math.floor(new Date(2026, 10, 7, 9, 41).getTime() / 1000);
const changed: ProtectionReport = {
  seq: 2, state: "verified", level: "standard", stopped: null, problem: null,
  head: { level: "standard", seq: 2, prev: "p", signed_at: BigInt(at), signer_device_id: "d2", signature: "s" },
  signer: { id: "d2", listed: true, thisDevice: false }, changedBy: { id: "d2" },
};
const task = (over: Partial<Task>): Task => ({
  id: "t1", title: "Send the launch brief to Priya", notes: "", listId: "l", due: "2026-11-07T12:00", priority: "none", done: false, completedAt: null, deletedAt: null,
  checklist: [], tags: [], projectId: null, sectionId: null, repeat: null, reminder: 0, completions: [], overrideOf: null, createdAt: "", updatedAt: "", ...over,
});
function Count() {
  return <span data-testid="count">{useNotifications().unread}</span>;
}
const ui = () => render(<NotificationsProvider><Count /><NotificationsPage /></NotificationsProvider>);

beforeEach(() => {
  localStorage.clear();
  firstRunDoneForTests();
  read.mockReset();
  read.mockResolvedValue({ ...changed, changedBy: null });
  navigate.mockReset();
  openTask.mockReset();
  tasks = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("Notifications", () => {
  it("all caught up is centred near the top of the page, inside the page's padding (Planner Designs p-notif-empty)", async () => {
    ui();
    const empty = (await screen.findByText("You’re all caught up")).closest(".empty")!;
    expect(empty).toHaveClass("notif-empty");
    expect(empty.parentElement).toHaveClass("pad");
    const nodeFs = "node:fs";
    const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, encoding: "utf8"): string };
    const css = fs.readFileSync(`${(globalThis as { process?: { cwd(): string } }).process!.cwd()}/src/styles/app.css`, "utf8");
    expect(css).toMatch(/\.notif-empty \{ align-items: center; justify-content: flex-start; text-align: center; padding-top: var\(--sp-80\); \}/);
  });

  it("is calm when there is nothing, with a way to the notification settings", async () => {
    ui();
    expect(await screen.findByText("You’re all caught up")).toBeInTheDocument();
    expect(screen.getByText("Reminders and changes to shared lists appear here.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Notification settings" }));
    expect(navigate).toHaveBeenCalledWith("/settings");
    expect(takeSettingsTarget()).toBe("Notifications");
  });

  it("lists a reminder that has come due as unread, opens its task, and marks all as read", async () => {
    tasks = [task({})];
    ui();
    expect(await screen.findByText("Send the launch brief to Priya is due at 12:00")).toBeInTheDocument();
    expect(screen.getByText("1 unread")).toBeInTheDocument();
    expect(screen.getByTestId("count")).toHaveTextContent("1");
    await userEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
    expect(screen.getByText("All caught up")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeDisabled(); // nothing left to mark
    expect(screen.getByTestId("count")).toHaveTextContent("0");
    await userEvent.click(screen.getByRole("button", { name: "Open task" }));
    expect(openTask).toHaveBeenCalledWith("t1");
  });

  it("words a due date: a time only for a timed task due today, a day for the others, and 'was due' once late", () => {
    const now = new Date(2026, 10, 7, 12, 30); // Saturday 7 November
    expect(dueWords("Pay rent", "2026-11-07", now)).toBe("Pay rent is due today");
    expect(dueWords("Pay rent", "2026-11-08", now)).toBe("Pay rent is due tomorrow");
    expect(dueWords("Pay rent", "2026-11-09", now)).toBe("Pay rent is due Monday 9 November");
    expect(dueWords("Pay rent", "2026-11-06", now)).toBe("Pay rent was due yesterday");
    expect(dueWords("Pay rent", "2026-11-04", now)).toBe("Pay rent was due Wednesday 4 November");
    expect(dueWords("Send it", "2026-11-07T12:00", now)).toBe("Send it is due at 12:00");
    expect(dueWords("Send it", "2026-11-06T18:00", now)).toBe("Send it was due yesterday"); // a date alone: no time once late
  });

  it("an all-day reminder shows no time", async () => {
    tasks = [task({ id: "t2", title: "Pay rent", due: "2026-11-07" })];
    ui();
    expect(await screen.findByText("Pay rent is due today")).toBeInTheDocument();
  });

  it("what was read is kept for each account: marking one account's reminders read leaves another's unread", async () => {
    tasks = [task({})];
    auth.session = { accountId: "acct-1", deviceState: "trusted", deviceId: "d1" };
    ui();
    await userEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));
    expect(screen.getByTestId("count")).toHaveTextContent("0");
    cleanup();
    auth.session = { accountId: "acct-2", deviceState: "trusted", deviceId: "d9" };
    ui();
    expect(await screen.findByText("1 unread")).toBeInTheDocument(); // another account's marks do not reach this one
    auth.session = { accountId: "acct-1", deviceState: "trusted", deviceId: "d1" };
  });

  it("a reminder that has not come due is not listed", async () => {
    tasks = [task({ due: "2026-11-07T15:00" })];
    ui();
    expect(await screen.findByText("You’re all caught up")).toBeInTheDocument();
  });

  it("shows a protection change under Account (1) above Reminders, links to account.orbyn.dev/protection, and marks it read on click (p-notif-protection-changed)", async () => {
    tasks = [task({})];
    read.mockResolvedValue(changed);
    ui();
    const title = await screen.findByText("Data protection changed");
    const item = title.closest("li")!;
    expect(item).toHaveTextContent("Data protection changed — Your account protection was updated.");
    expect(within(item).getByLabelText("Unread")).toBeInTheDocument();

    const accountHeading = screen.getByText("Account").closest(".bh")!;
    expect(accountHeading).toHaveTextContent("Account1");
    const remindersHeading = screen.getByText("Reminders").closest(".bh")!;
    expect(accountHeading.compareDocumentPosition(remindersHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const link = within(item).getByRole("link", { name: "Review in Orbyn Account ↗" });
    expect(link).toHaveAttribute("href", "https://account.orbyn.dev/protection");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");

    await userEvent.click(link);
    expect(navigate).not.toHaveBeenCalled();
    expect(within(item).queryByLabelText("Unread")).toBeNull();
  });

  it("uses VITE_ACCOUNT_URL for the protection-changed handoff link", async () => {
    vi.stubEnv("VITE_ACCOUNT_URL", "https://account-staging.orbyn.dev/");
    read.mockResolvedValue(changed);
    ui();
    const link = await screen.findByRole("link", { name: "Review in Orbyn Account ↗" });
    expect(link).toHaveAttribute("href", "https://account-staging.orbyn.dev/protection");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});
