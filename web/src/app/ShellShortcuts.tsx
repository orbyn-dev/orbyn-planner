import { useEffect } from "react";
import { SHORTCUT_ACTIONS } from "../core/shortcuts/actions";
import { isAppShortcut } from "../lib/shortcuts";
import { useAuth } from "../state/account";
import { useNotifications } from "../state/notifications";
import { useRouter } from "../state/router";
import { setSettingsTarget } from "../state/settingsTarget";
import { requestShell, type ShellRequest } from "../state/shellRequests";
import { hasMacShortcuts, matchShortcut } from "../state/shortcuts";
import { useStore } from "../state/store";
import { dialogBackgroundLocked } from "../ui/primitives/useDialog";
import { useUi } from "../ui/product/UiProvider";
import { getSidebarSnapshot } from "./sidebarControls";

const shellKeys = SHORTCUT_ACTIONS.filter((action) => action.group !== "selected").map((action) => action.id);

export function ShellShortcuts({ setup }: { setup: boolean }) {
  const ui = useUi();
  const router = useRouter();
  const store = useStore();
  const overlay = useAuth()?.overlay;
  const { markAllRead } = useNotifications();

  useEffect(() => {
    const open = (path: string, request: ShellRequest) => {
      requestShell(request);
      router.navigate(path);
    };
    const onKey = (event: KeyboardEvent) => {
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

      // Signing in from the planner leaves the shell mounted behind the account screens.
      if (overlay) return;
      const id = matchShortcut(event, shellKeys);
      if (!id) return;
      event.preventDefault();
      if (id === "search" && ui.searchOpen) return ui.closeSearch();
      if (setup || dialogBackgroundLocked()) return;

      switch (id) {
        case "today": case "tasks": case "calendar": case "projects":
        case "lists": case "notifications": case "completed": case "settings":
          return router.navigate(`/${id}`);
        case "back":
          if (router.canGoBack) router.back();
          return;
        case "forward":
          if (router.canGoForward) router.forward();
          return;
        case "toggle-sidebar": return getSidebarSnapshot()?.toggle();
        case "manage-calendars":
          setSettingsTarget("Calendars");
          return router.navigate("/settings");
      }

      const state = store.getState();
      if (!state.ready) return;
      switch (id) {
        case "search": return ui.openSearch();
        case "new-task": return ui.openNewTask();
        case "new-event": return ui.openNewEvent();
        case "new-project": return open("/projects", { kind: id });
        case "new-list": return open("/lists", { kind: id });
        case "inbox": {
          const inbox = state.lists.find((list) => list.isInbox);
          if (inbox) ui.selectList(inbox.id);
          return router.navigate("/lists");
        }
        case "tasks-list": return open("/tasks", { kind: "tasks-view", view: "list" });
        case "tasks-board": return open("/tasks", { kind: "tasks-view", view: "board" });
        case "calendar-month": return open("/calendar", { kind: "calendar-view", view: "month" });
        case "calendar-week": return open("/calendar", { kind: "calendar-view", view: "week" });
        case "calendar-day": return open("/calendar", { kind: "calendar-view", view: "day" });
        case "calendar-agenda": return open("/calendar", { kind: "calendar-view", view: "agenda" });
        case "calendar-today": return open("/calendar", { kind: id });
        case "projects-active": return open("/projects", { kind: "projects-show", show: "active" });
        case "projects-done": return open("/projects", { kind: "projects-show", show: "done" });
        case "mark-all-read": return markAllRead();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ui, router, store, overlay, markAllRead, setup]);
  return null;
}
