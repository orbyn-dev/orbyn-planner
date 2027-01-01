import { useCallback, useEffect, useSyncExternalStore, type ContextType, type ReactNode } from "react";
import { SHORTCUT_ACTIONS, type ShortcutId } from "../core/shortcuts/actions";
import { isAppShortcut } from "../lib/shortcuts";
import { useAssistantIdentity } from "../state/assistantIdentity";
import { useAuth } from "../state/account";
import { useNotifications } from "../state/notifications";
import { useRouter } from "../state/router";
import { setSettingsTarget } from "../state/settingsTarget";
import { requestShell, type ShellRequest } from "../state/shellRequests";
import { hasMacShortcuts, isRecordingShortcut, matchShortcut } from "../state/shortcuts";
import { useStore } from "../state/store";
import { dialogBackgroundLocked, subscribeDialogBackground } from "../ui/primitives/useDialog";
import { popoverOpen } from "../ui/primitives/usePopover";
import { useUi } from "../ui/product/UiProvider";
import { useContextMenuHost } from "../ui/primitives/ContextMenu";
import { menuItems, ShellMenuContext } from "./shellMenus";
import { getSidebarSnapshot } from "./sidebarControls";

const shellKeys = SHORTCUT_ACTIONS.filter((action) => action.group !== "selected").map((action) => action.id);

export function ShellShortcuts({ setup, newEvent, children }: { setup: boolean; newEvent?: () => void; children: ReactNode }) {
  const ui = useUi();
  const router = useRouter();
  const store = useStore();
  const assistant = useAssistantIdentity();
  const overlay = useAuth()?.overlay;
  const { markAllRead } = useNotifications();

  const locked = useSyncExternalStore(subscribeDialogBackground, dialogBackgroundLocked);
  const mac = hasMacShortcuts();
  const { bind, menu } = useContextMenuHost(mac && !setup && !overlay && !locked);
  const action = useCallback((id: ShortcutId) => {
    const open = (path: string, request: ShellRequest) => {
      requestShell(request);
      router.navigate(path);
    };
    switch (id) {
      case "today": case "assistant": case "tasks": case "calendar": case "projects": case "progress":
      case "lists": case "notifications": case "completed": case "settings":
        return () => router.navigate(`/${id}`);
      case "back": return router.canGoBack ? router.back : undefined;
      case "forward": return router.canGoForward ? router.forward : undefined;
      case "toggle-sidebar": return () => getSidebarSnapshot()?.toggle();
      case "manage-calendars": return () => {
        setSettingsTarget("Calendars");
        router.navigate("/settings");
      };
    }

    const state = store.getState();
    if (!state.ready) return;
    switch (id) {
      case "search": return () => ui.openSearch();
      case "new-task": return () => ui.openNewTask();
      case "new-event": return newEvent ?? (() => ui.openNewEvent());
      case "new-project": return () => open("/projects", { kind: id });
      case "new-list": return () => open("/lists", { kind: id });
      case "inbox": return () => {
        const inbox = state.lists.find((list) => list.isInbox);
        if (inbox) ui.selectList(inbox.id);
        router.navigate("/lists");
      };
      case "tasks-list": return () => open("/tasks", { kind: "tasks-view", view: "list" });
      case "tasks-board": return () => open("/tasks", { kind: "tasks-view", view: "board" });
      case "calendar-month": return () => open("/calendar", { kind: "calendar-view", view: "month" });
      case "calendar-week": return () => open("/calendar", { kind: "calendar-view", view: "week" });
      case "calendar-day": return () => open("/calendar", { kind: "calendar-view", view: "day" });
      case "calendar-agenda": return () => open("/calendar", { kind: "calendar-view", view: "agenda" });
      case "calendar-today": return () => open("/calendar", { kind: id });
      case "projects-active": return () => open("/projects", { kind: "projects-show", show: "active" });
      case "projects-done": return () => open("/projects", { kind: "projects-show", show: "done" });
      case "mark-all-read": return () => markAllRead();
    }
  }, [ui, router, store, markAllRead, newEvent]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || overlay || ui.newEventDate !== null) return;
      if (!hasMacShortcuts()) {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
          event.preventDefault();
          if (ui.searchOpen) ui.closeSearch();
          else ui.openSearch();
          return;
        }
        const newTask = isAppShortcut(event, "n");
        if (!newTask && !isAppShortcut(event, ",")) return;
        event.preventDefault();
        if (dialogBackgroundLocked()) return;
        if (!newTask) router.navigate("/settings");
        else if (store.getState().ready && !setup) ui.openNewTask();
        return;
      }

      if (popoverOpen()) return;
      const id = matchShortcut(event, shellKeys);
      if (!id) return;
      event.preventDefault();
      if (id === "search" && ui.searchOpen) return ui.closeSearch();
      if (setup || dialogBackgroundLocked()) return;

      action(id)?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ui, router, store, overlay, action, setup]);

  if (!mac) return children;
  const trigger: ContextType<typeof ShellMenuContext> = (label, target, selected) => {
    if (setup || overlay || locked) return {};
    const handlers = bind(label, () => isRecordingShortcut() ? [] : menuItems(target, action, store, router, ui, assistant?.name));
    return {
      draggable: false,
      onContextMenu: handlers.onContextMenu,
      onKeyDown(event) {
        handlers.onKeyDown(event);
        if (!event.defaultPrevented && !popoverOpen()) selected?.(event);
      },
    };
  };
  return (
    <ShellMenuContext.Provider value={trigger}>
      {children}
      {menu}
    </ShellMenuContext.Provider>
  );
}
