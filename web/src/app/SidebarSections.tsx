import { useShellMenu } from "./shellMenus";
import { useCallback, useMemo } from "react";
import { addDays, dateKey, dateOf } from "../core/planner/dates";
import { expandEvents } from "../core/planner/occurrences";
import { lastDayOf } from "../core/planner/wall";
import type { ShortcutId } from "../core/shortcuts/actions";
import { openCount } from "../features/tasks";
import { matchShortcut } from "../state/shortcuts";
import { useNow } from "../state/clock";
import { usePrefs } from "../state/prefs";
import { useRouter } from "../state/router";
import { usePlannerSelector, useStore } from "../state/store";
import { Icon } from "../ui/primitives/Icon";
import { dialogBackgroundLocked } from "../ui/primitives/useDialog";
import { MonthGrid } from "../ui/product/MonthGrid";
import { useUi } from "../ui/product/UiProvider";
import { calendarActions, dayActions, listActions } from "./sidebarActions";

function onItemKey(event: React.KeyboardEvent<HTMLElement>, actions: Partial<Record<ShortcutId, () => void>>, ready: boolean) {
  if (event.currentTarget !== document.activeElement || dialogBackgroundLocked()) return;
  const id = matchShortcut(event.nativeEvent, Object.keys(actions) as ShortcutId[]);
  if (!id || (!ready && id !== "selected-open")) return;
  const run = actions[id];
  if (!run) return;
  event.preventDefault();
  event.stopPropagation();
  run();
}

/** Beyond this many, the rest are under All lists. */
const SHOWN_LISTS = 8;

/** The month: days with events are dotted, and a day opens in Calendar. */
export function SideMonth() {
  const ui = useUi();
  const menu = useShellMenu();
  const ready = usePlannerSelector((state) => state.ready);
  const events = usePlannerSelector((state) => state.events);
  const calendars = usePlannerSelector((state) => state.calendars);
  const today = dateKey(useNow());
  const { prefs } = usePrefs();
  const { navigate } = useRouter();
  const shown = useMemo(() => {
    const visible = new Set(calendars.filter((c) => c.visible).map((c) => c.id));
    return events.filter((e) => visible.has(e.calendarId));
  }, [events, calendars]);
  const marks = useCallback((from: string, to: string) => {
    const days = new Set<string>();
    for (const o of expandEvents(shown, from, to)) {
      const last = lastDayOf(o.start, o.end, o.allDay);
      const end = last < to ? last : to;
      for (let day = o.date > from ? o.date : from; day <= end; day = dateKey(addDays(dateOf(day), 1))) days.add(day);
    }
    return days;
  }, [shown]);
  return (
    <section aria-label="Month" className="side-month">
      <MonthGrid value="" today={today} weekStart={prefs.weekStart} label="Open a day in Calendar" marks={marks}
        onPick={(day) => dayActions(day, ui, navigate)["selected-open"]()}
        dayMenu={(day) => menu(day, { day }, (event) => onItemKey(event, dayActions(day, ui, navigate), ready))}
      />
    </section>
  );
}

/** Inbox, then the person's lists, each with its open tasks; a zero count is hidden. */
export function SideLists() {
  const menu = useShellMenu();
  const ready = usePlannerSelector((state) => state.ready);
  const lists = usePlannerSelector((state) => state.lists);
  const tasks = usePlannerSelector((state) => state.tasks);
  const ui = useUi();
  const { path, navigate } = useRouter();
  const inbox = lists.find((l) => l.isInbox);
  const rows = useMemo(
    () => [...lists.filter((l) => l.isInbox), ...lists.filter((l) => !l.isInbox).slice(0, SHOWN_LISTS)].map((list) => ({ list, open: openCount(tasks, list.id) })),
    [lists, tasks],
  );
  const current = path === "/lists" ? (ui.listId ?? inbox?.id) : null;
  return (
    <nav aria-label="Lists" className="side-group">
      <div className="grp" aria-hidden="true">Lists</div>
      {rows.map(({ list, open }) => {
        const actions = listActions(list, ui, navigate);
        return (
          <button
            key={list.id}
            type="button"
            className={current === list.id ? "nav on" : "nav"}
            aria-current={current === list.id ? "page" : undefined}
            onClick={actions["selected-open"]}
            {...menu(list.name, { list }, (event) => onItemKey(event, actions, ready))}
          >
            {list.isInbox ? <Icon name="inbox" /> : <span className="side-mark" aria-hidden="true"><span className="sw" style={{ background: `var(--${list.colour})` }} /></span>}
            <span className="lbl">{list.name}</span>
            {open > 0 && <span className="n" aria-label={`${open} open`}>{open}</span>}
          </button>
        );
      })}
      <button {...menu("All lists", "lists")} type="button" className="nav" onClick={() => navigate("/lists")}>
        <Icon name="list" />
        <span className="lbl">All lists</span>
      </button>
    </nav>
  );
}

/** The person's calendars: unticked ones are hidden from every view, as in Calendar's own menu. */
export function SideCalendars() {
  const { navigate } = useRouter();
  const store = useStore();
  const menu = useShellMenu();
  const ready = usePlannerSelector((state) => state.ready);
  const calendars = usePlannerSelector((state) => state.calendars);
  if (calendars.length === 0) return null;
  return (
    <div role="group" aria-label="Calendars" className="side-group">
      <div className="grp" aria-hidden="true">Calendars</div>
      {calendars.map((c) => {
        const actions = calendarActions(c, store, navigate);
        return (
          <button
            key={c.id}
            type="button"
            role="checkbox"
            aria-checked={c.visible}
            disabled={!ready}
            className="nav side-cal"
            onClick={actions["selected-toggle-calendar"]}
            {...menu(c.name, { calendar: c }, (event) => onItemKey(event, actions, ready))}
          >
            <span className="side-tick" style={c.visible ? { background: `var(--${c.colour})`, borderColor: "transparent" } : undefined} aria-hidden="true">{c.visible && <Icon name="check2" />}</span>
            <span className="lbl">{c.name}</span>
          </button>
        );
      })}
    </div>
  );
}
