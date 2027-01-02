import { useAssistantProfile } from "../state/assistantProfile";
import { act, fireEvent, renderHook, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMemoryKeyStore } from "../data/account/keyStore";
import { createAuthServices } from "../state/services/auth";
import { LocalStore } from "../data/local/LocalStore";
import { MemoryPersistence } from "../data/local/persistence";
import { PREFS_KEY } from "../state/prefs";
import { ClockProvider } from "../state/clock";
import { resetShortcuts, setShortcut } from "../state/shortcuts";
import { currentChoice } from "../ui/theme";
import { App } from "./App";

const now = new Date("2026-12-22T10:00:00");
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke: vi.fn().mockResolvedValue(false) });
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  window.history.replaceState(null, "", "/today");
});
afterEach(() => {
  act(resetShortcuts);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => now, broadcast: false });
  await store.ready;
  store.addList("Work", "c2");
  store.addCalendar("Team", "c3");
  render(<ClockProvider value={() => now}><App store={store} /></ClockProvider>);
  return store;
}

const top = () => within(screen.getByRole("banner", { name: "Window" }));
const side = () => within(screen.getByRole("complementary", { name: "" }));
const tab = (name: string) => (name === "Projects" ? side() : top()).getByRole("link", { name });

it("keeps the shortcut and context menu when Tasks moves to the sidebar", async () => {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ sidebarPages: ["/tasks"] }));
  await open();
  const tasks = side().getByRole("link", { name: "Tasks" });
  expect(tasks).toHaveAttribute("title", "Tasks (⌘2)");
  fireEvent.contextMenu(tasks);
  choose("Open Tasks");
  expect(location.pathname).toBe("/tasks");
});
const button = (name: string) => side().getByRole("button", { name });
const choose = (label: string) => fireEvent.click(screen.getByText(label, { selector: ".context-label" }));

function checkMenu(menu: HTMLElement, expected: string) {
  const rows = Array.from(menu.children, (row) => {
    if (row.tagName === "HR") return "-";
    const key = row.querySelector(".context-key")?.textContent;
    return row.querySelector(".context-label")?.textContent + (key ? " " + key : row.hasAttribute("aria-haspopup") ? " ▸" : "");
  });
  expect(rows).toEqual(expected.split(" | "));
}

const create = "New task ⌘N | New event ⇧⌘E | New project ⇧⌘P | New list ⇧⌘L";
const lists = "Open All lists ⌘6 | - | New list ⇧⌘L";
const settings = "Open Settings ⌘, | - | Theme ▸";
const calendar = "Shown Space | Show only this ⌥⌘O | - | Rename ⌥⌘R | Colour ▸ | - | Manage calendars ⇧⌘M";

it("keeps calendar and shell context menus and their shortcuts separate", async () => {
  window.history.replaceState(null, "", "/calendar");
  const store = await open();
  act(() => { store.addEvent({ title: "Booking", start: "2026-12-22T09:00", end: "2026-12-22T10:00" }); });
  const block = await screen.findByRole("button", { name: /Booking/ });
  act(() => block.focus());
  fireEvent.contextMenu(block);
  const menu = screen.getByRole("menu", { name: "Event actions" });
  fireEvent.keyDown(menu, { key: "2", metaKey: true });
  expect(location.pathname).toBe("/calendar");
  fireEvent.contextMenu(tab("Tasks"));
  expect(screen.queryByRole("menu", { name: "Event actions" })).toBeNull();
  const shell = screen.getByRole("menu");
  expect(fireEvent.keyDown(shell, { key: "c", metaKey: true })).toBe(true);
  expect(fireEvent.copy(shell)).toBe(true);
  fireEvent.keyDown(shell, { key: "Escape" });
  expect(fireEvent.keyDown(block, { key: "c", metaKey: true })).toBe(false);
  expect(screen.getAllByText(/Copied “Booking”/)).toHaveLength(1);

  fireEvent.keyDown(block, { key: "ArrowRight" });
  await act(() => store.flush());
  expect(store.getState().events).toMatchObject([{ start: "2026-12-23T09:00" }]);
  const moved = screen.getByRole("button", { name: /Booking/ });
  act(() => { expect(setShortcut("tasks", "meta+d")).toBe(true); });
  fireEvent.keyDown(moved, { key: "d", metaKey: true });
  expect(location.pathname).toBe("/calendar");
  expect(screen.getByRole("dialog", { name: "New event" })).toBeInTheDocument();
  expect(screen.getByLabelText("Title")).toHaveValue("Booking");
});

it.each([
  ["Today", () => tab("Today"), "Open Today ⌘1 | - | New task ⌘N | New event ⇧⌘E", "New event", "New event"],
  ["Tasks", () => tab("Tasks"), "Open Tasks ⌘2 | - | New task ⌘N | Search tasks ⌘K | - | As List ⌃⌘1 | As Board ⌃⌘2 | - | Completed and deleted ⇧⌘D", "Search tasks", "Search or add"],
  ["Calendar", () => tab("Calendar"), "Open Calendar ⌘3 | - | New event ⇧⌘E | Go to today ⌘T | - | Month ⌃⌘3 | Week ⌃⌘4 | Day ⌃⌘5 | Agenda ⌃⌘6 | - | Manage calendars ⇧⌘M", "Agenda", "/calendar"],
  ["Projects", () => tab("Projects"), "Open Projects ⌘4 | - | New project ⇧⌘P | - | Active ⌃⌘7 | Done ⌃⌘8", "Done", "/projects"],
  ["Bell", () => tab("Notifications"), "Open Notifications ⌘7 | - | Mark all as read ⇧⌘R", "Open Notifications", "/notifications"],
  ["Profile", () => top().getByRole("button", { name: /Profile,/ }), "Sign in | - | Theme ▸ | Settings ⌘,", "Settings", "/settings"],
  ["New task", () => button("New task"), create, "New event", "New event"],
  ["Day", () => button("Tuesday 29 December"), "Open Tue 29 Dec ↩ | - | New event on this day ⌥⌘E | New task for this day ⌥⌘N", "New task for this day", "New task"],
  ["Inbox", () => button("Inbox"), "Open Inbox ⌘5 | - | New task in Inbox ⌥⌘N | - | Completed and deleted ⇧⌘D", "New task in Inbox", "New task"],
  ["Work", () => button("Work"), "Open Work ↩ | - | New task in Work ⌥⌘N | - | Rename ⌥⌘R | Colour ▸ | - | Completed and deleted ⇧⌘D", "Colour", "Green"],
  ["All lists", () => button("All lists"), lists, "New list", "/lists"],
  ["Team", () => side().getByRole("checkbox", { name: "Team" }), calendar, "Show only this", "/today"],
  ["Settings", () => side().getByRole("link", { name: "Settings" }), settings, "Theme", "System"],
] as const)("opens the %s menu without activating the control", async (name, trigger, rows, action, result) => {
  const store = await open();
  const control = trigger();
  fireEvent.contextMenu(control);
  checkMenu(screen.getByRole("menu"), rows);
  expect(location.pathname).toBe("/today");
  expect(screen.queryByRole("dialog")).toBeNull();
  if (name === "Team") expect(screen.getByRole("menuitemcheckbox")).toBeChecked();
  choose(action);
  if (action === "Theme" || action === "Colour") {
    const submenu = screen.getByRole("menu", { name: action });
    checkMenu(submenu, action === "Theme" ? "System | Light | Dark | Dim" : "Blue | Green | Purple | Orange");
    expect(within(submenu).getByRole("menuitemradio", { checked: true })).toHaveAccessibleName(result);
    if (action === "Theme") {
      choose("Dim");
      expect(currentChoice()).toBe("dim");
    } else {
      choose("Orange");
      expect(store.getState().lists.find((l) => l.name === "Work")?.colour).toBe("c4");
    }
  } else if (result.startsWith("/")) expect(location.pathname).toBe(result);
  else expect(screen.getByRole("dialog", { name: result })).toBeInTheDocument();
  if (name === "Day") expect(screen.getByLabelText("Due")).toHaveValue("Tue 29 Dec");
  if (name === "Inbox") expect(screen.getByLabelText("List")).toHaveValue(store.getState().lists.find((l) => l.isInbox)?.id);
  if (name === "Team") expect(side().getByRole("checkbox", { name: "Personal" })).not.toBeChecked();
  if (name === "All lists") expect(await screen.findByLabelText("New list name")).toHaveFocus();
});

it.each([["Tasks", "As Board", "Board"], ["Calendar", "Agenda", "Agenda"], ["Projects", "Done", "Done"]])("ticks only the mounted %s view", async (name, label, view) => {
  await open();
  fireEvent.contextMenu(tab(name));
  expect(screen.queryByRole("menuitemradio", { checked: true })).toBeNull();
  choose(label);
  await screen.findByRole("radio", { name: view, checked: true });
  fireEvent.contextMenu(tab(name));
  expect(screen.getByRole("menuitemradio", { checked: true })).toHaveAccessibleName(label);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.click(tab("Today"));
  fireEvent.contextMenu(tab(name));
  expect(screen.queryByRole("menuitemradio", { checked: true })).toBeNull();
});

it("jumps multiple entries in each direction and labels only the nearest shortcut", async () => {
  await open();
  fireEvent.click(tab("Tasks"));
  fireEvent.click(tab("Calendar"));
  for (const [title, rows, name] of [["Back (⌘[)", "Tasks ⌘[ | Today", "Today"], ["Forward (⌘])", "Tasks ⌘] | Calendar", "Calendar"]] as const) {
    fireEvent.contextMenu(top().getByTitle(title));
    checkMenu(screen.getByRole("menu"), rows);
    choose(name);
    await waitFor(() => expect(location.pathname).toBe("/" + name.toLowerCase()));
  }
});

it("keeps the three collapsed menus and uses changed and removed shortcuts", async () => {
  await open();
  act(() => {
    setShortcut("new-task", null);
    setShortcut("new-list", "meta+j");
  });
  fireEvent.click(top().getByTitle("Collapse sidebar (⌃⌘S)"));
  for (const [control, rows] of [[button("New task"), create], [side().getByRole("link", { name: "Lists" }), lists], [side().getByRole("link", { name: "Settings" }), settings]] as const) {
    fireEvent.contextMenu(control);
    checkMenu(screen.getByRole("menu"), rows.replace(" ⌘N", "").replace("⇧⌘L", "⌘J"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  }
});

it("shares focus between the keyboard menu and selected shortcut without starting Rename on hover", async () => {
  await open();
  const work = button("Work");
  work.focus();
  fireEvent.keyDown(work, { key: "F10", shiftKey: true });
  fireEvent.mouseEnter(screen.getByRole("menuitem", { name: "Rename" }));
  expect(location.pathname).toBe("/today");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(work).toHaveFocus();
  fireEvent.keyDown(work, { key: "r", altKey: true, metaKey: true });
  expect(await screen.findByLabelText("List name")).toHaveValue("Work");
});

it("disables data actions until ready and leaves simple navigation available", async () => {
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  const partial = { ...store.getState(), ready: false };
  vi.spyOn(store, "getState").mockReturnValue(partial);
  render(<App store={store} />);
  fireEvent.contextMenu(tab("Tasks"));
  expect(screen.getByRole("menuitem", { name: "New task" })).toBeDisabled();
  expect(screen.getByRole("menuitem", { name: "Search tasks" })).toBeDisabled();
  expect(screen.getByRole("menuitemradio", { name: "As Board" })).toBeDisabled();
  choose("Open Tasks");
  expect(location.pathname).toBe("/tasks");
});

it("blocks background menus during setup and dialogs", async () => {
  localStorage.removeItem("orbyn-planner.first-run.local");
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  render(<App store={store} />);
  await screen.findByRole("region", { name: "Welcome to Orbyn Planner" });
  fireEvent.contextMenu(tab("Today"));
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(tab("Tasks"));
  fireEvent.contextMenu(tab("Today"));
  choose("New event");
  fireEvent.contextMenu(tab("Tasks"));
  expect(screen.queryByRole("menu")).toBeNull();
});

it("opens the signed-in account from Profile", async () => {
  const keys = createMemoryKeyStore();
  await keys.saveSession({
    token: "synthetic-token", accountId: "account-a", deviceId: "device-a", deviceState: "trusted",
    expiresAt: "2099-01-01T00:00:00Z", email: "sam@example.test", name: "Sam",
  });
  const auth = createAuthServices({ keys, ensureCrypto: async () => {}, fetch: async () => { throw new TypeError("offline"); } });
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  render(<App store={store} auth={auth} />);
  fireEvent.contextMenu(await screen.findByRole("button", { name: "Profile, Sam" }));
  checkMenu(screen.getByRole("menu"), "Account | - | Theme ▸ | Settings ⌘,");
  choose("Account");
  expect(await screen.findByRole("heading", { name: "Account", level: 2 })).toBeInTheDocument();
});

it("changes a subscribed calendar's local colour without toggling it", async () => {
  const store = await open();
  act(() => { store.addSubscription("Holidays", "c1", "https://example.test/holidays.ics"); });
  const feed = side().getByRole("checkbox", { name: "Holidays" });
  fireEvent.contextMenu(feed, { ctrlKey: true });
  fireEvent.click(feed, { ctrlKey: true });
  checkMenu(screen.getByRole("menu"), calendar);
  choose("Colour");
  expect(screen.getByRole("menuitemradio", { checked: true })).toHaveAccessibleName("Blue");
  choose("Purple");
  expect(store.getState().calendars.find((c) => c.name === "Holidays")).toMatchObject({ visible: true, colour: "c3" });
});

it.each(["browser", "Win32", "Linux"])("leaves %s navigation alone", async (platform) => {
  if (platform === "browser") vi.unstubAllGlobals();
  else vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  await open();
  for (const control of [tab("Tasks"), button("Work"), button("Tuesday 29 December")]) {
    expect(fireEvent.contextMenu(control)).toBe(true);
    expect(fireEvent.keyDown(control, { key: "ContextMenu" })).toBe(true);
  }
  expect(screen.queryByRole("menu")).toBeNull();
});

it("keeps the selected day shortcut after closing its keyboard menu", async () => {
  await open();
  const day = button("Tuesday 29 December");
  day.focus();
  fireEvent.keyDown(day, { key: "ContextMenu" });
  expect(screen.getByRole("menuitem", { name: "Open Tue 29 Dec" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.keyDown(day, { key: "e", altKey: true, metaKey: true });
  expect(screen.getByLabelText("When")).toHaveValue("Tue 29 Dec, 11:00 – 12:00");
});

it("keeps selected shortcuts and sidebar menus out of the welcome steps", async () => {
  localStorage.removeItem("orbyn-planner.first-run.local");
  const store = new LocalStore({ persistence: new MemoryPersistence(), now: () => now, broadcast: false });
  await store.ready;
  render(<ClockProvider value={() => now}><App store={store} /></ClockProvider>);
  await screen.findByRole("region", { name: "Welcome to Orbyn Planner" });
  act(() => { store.addList("Work", "c2"); });
  for (const item of [button("Tuesday 29 December"), button("Work"), button("Inbox")]) {
    item.focus();
    for (const key of ["n", "e"]) fireEvent.keyDown(item, { key, altKey: true, metaKey: true });
    fireEvent.contextMenu(item);
    fireEvent.keyDown(item, { key: "ContextMenu" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  }
});

it.each(["shortcut", "Today", "Calendar", "New task"])("uses the displayed day for New event from %s", async (source) => {
  await open();
  fireEvent.click(button("Tuesday 29 December"));
  await screen.findByRole("heading", { name: "Tuesday 29 December" });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  if (source === "shortcut") fireEvent.keyDown(window, { key: "e", shiftKey: true, metaKey: true });
  else {
    fireEvent.contextMenu(source === "New task" ? button(source) : tab(source));
    choose("New event");
  }
  expect(screen.getByLabelText("When")).toHaveValue("Wed 30 Dec, 11:00 – 12:00");
});

it("announces reassigned shortcuts separately from menu item names", async () => {
  await open();
  act(() => { setShortcut("new-event", "alt+meta+j"); });
  fireEvent.contextMenu(tab("Today"));
  expect(screen.getByRole("menuitem", { name: "New event" })).toHaveAttribute("aria-keyshortcuts", "Alt+Meta+J");
});

it("blocks calendar keys behind sign-in", async () => {
  localStorage.setItem("orbyn-planner.local-only", "1");
  window.history.replaceState(null, "", "/calendar");
  const auth = createAuthServices({ keys: createMemoryKeyStore(), ensureCrypto: async () => {} });
  const store = new LocalStore({ persistence: new MemoryPersistence(), broadcast: false });
  await store.ready;
  store.addEvent({ title: "Booking", start: "2026-12-22T09:00", end: "2026-12-22T10:00" });
  render(<ClockProvider value={() => now}><App store={store} auth={auth} /></ClockProvider>);
  (await screen.findByRole("button", { name: /Booking/ })).focus();
  fireEvent.click(screen.getByRole("button", { name: /Profile,/ }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const create = await screen.findByRole("button", { name: "Create an account" });
  create.focus();
  fireEvent.keyDown(create, { key: "d", metaKey: true });
  expect(screen.queryByRole("dialog", { name: "New event" })).toBeNull();
});

it.each(["k", "n", ","])("keeps Ctrl+%s inside Event actions on Windows", async key => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  window.history.replaceState(null, "", "/calendar");
  await open();
  await screen.findByRole("radio", { name: "Week" });
  fireEvent.contextMenu(document.querySelector("[data-slot]")!);
  fireEvent.keyDown(screen.getByRole("menu"), { key, ctrlKey: true });
  expect(location.pathname).toBe("/calendar");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["browser", "Windows"])("allows Search over Calendars but keeps it out of New event in %s", async platform => {
  if (platform === "browser") vi.unstubAllGlobals();
  else vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  window.history.replaceState(null, "", "/calendar");
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Calendars" }));
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(screen.getByRole("dialog", { name: "Search or add" })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  fireEvent.click(screen.getByRole("button", { name: "New event" }));
  fireEvent.keyDown(screen.getByLabelText("Title"), { key: "k", ctrlKey: true });
  expect(screen.queryByRole("dialog", { name: "Search or add" })).toBeNull();
});

it.each(["Orb", "Ada"])("uses %s in the page menu, title and both history directions", async name => {
  const { result } = renderHook(useAssistantProfile);
  if (name === "Ada") act(() => result.current.change({ name }));
  await open();
  fireEvent.contextMenu(side().getByRole("link", { name: name + ", assistant" }));
  choose("Open " + name);
  expect(location.pathname).toBe("/assistant");
  expect(document.title).toBe(name + " – Orbyn Planner");
  fireEvent.click(tab("Tasks"));
  for (const [title, rows, target] of [["Back (⌘[)", name + " ⌘[ | Today", "Today"], ["Forward (⌘])", name + " ⌘] | Tasks", "Tasks"]] as const) {
    fireEvent.contextMenu(top().getByTitle(title));
    checkMenu(screen.getByRole("menu"), rows);
    choose(target);
    await waitFor(() => expect(location.pathname).toBe("/" + target.toLowerCase()));
  }
});
