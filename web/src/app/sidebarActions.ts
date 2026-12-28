import type { PlannerCalendar, PlannerStore, TaskList } from "../core/planner/types";
import { requestCalendarDay } from "../state/calendarTarget";
import { setSettingsTarget } from "../state/settingsTarget";
import { requestShell } from "../state/shellRequests";
import type { useUi } from "../ui/product/UiProvider";

type Ui = ReturnType<typeof useUi>;
type Navigate = (path: string) => void;

export function listActions(list: TaskList, ui: Ui, navigate: Navigate) {
  const open = () => {
    ui.selectList(list.id);
    navigate("/lists");
  };
  return {
    "selected-open": open,
    "selected-new-task": () => ui.openNewTask({ listId: list.id }),
    "selected-rename": list.isInbox ? undefined : () => {
      requestShell({ kind: "rename-list", id: list.id });
      open();
    },
  };
}

export function calendarActions(calendar: PlannerCalendar, store: PlannerStore, navigate: Navigate) {
  return {
    "selected-toggle-calendar": () => store.updateCalendar(calendar.id, { visible: !calendar.visible }),
    "selected-only-calendar": () => {
      const { calendars } = store.getState();
      if (!calendars.some((c) => c.id === calendar.id)) return;
      for (const c of calendars) {
        const visible = c.id === calendar.id;
        if (c.visible !== visible) store.updateCalendar(c.id, { visible });
      }
    },
    "selected-rename": () => {
      requestShell({ kind: "rename-calendar", id: calendar.id });
      setSettingsTarget("Calendars");
      navigate("/settings");
    },
  };
}

export function dayActions(day: string, ui: Ui, navigate: Navigate) {
  return {
    "selected-open": () => {
      requestCalendarDay(day);
      navigate("/calendar");
    },
    "selected-new-event": () => ui.openNewEvent(day),
    "selected-new-task": () => ui.openNewTask({ due: day }),
  };
}
