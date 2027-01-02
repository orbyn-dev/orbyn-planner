import { useCallback, useMemo, useState, type KeyboardEvent, type TouchEvent } from "react";
import { usePrefs } from "../../state/prefs";
import { useUi } from "../../ui/product/UiProvider";
import { Icon } from "../../ui/primitives/Icon";
import { Modal } from "../../ui/primitives/Modal";
import { VirtualList } from "../../ui/primitives/VirtualList";
import { addDays, dateKey, dateOf, formatTime, isoWeek, MONTHS, parseDue, WEEKDAYS, weekLead, weekOrder } from "../../core/planner/dates";
import { usePlannerSelector } from "../../state/store";
import { occurrenceKey, sourceDate, expandEvents, type Occurrence } from "../../core/planner/occurrences";
import type { Task } from "../../core/planner/types";
import { Check, useTaskActions } from "../tasks";
import { useSyncController, useSyncState } from "../../state/sync";
import { SyncLine, useSyncStatus, withPersistence } from "../sync";
import { colourOf, phoneEventMeta } from "./presentation";
export { duration, phoneEventMeta as eventMeta } from "./presentation";

const dayName = (key: string) => `${WEEKDAYS[dateOf(key).getDay()]!.slice(0, 3)} ${dateOf(key).getDate()}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const shift = (key: string, days: number) => dateKey(addDays(dateOf(key), days));
/** How far a finger has to travel sideways before it is a swipe, in CSS pixels. */
const SWIPE_PX = 40;

function TaskLine({ task }: { task: Task }) {
  const { open } = useTaskActions(task);
  const parsed = task.due ? parseDue(task.due) : null;
  return (
    <li className={task.done ? "p-cal-row done" : "p-cal-row"} data-row-id={task.id}>
      <span className="time">{parsed?.hasTime ? formatTime(parsed.date) : "Any"}</span>
      <Check task={task} />
      <button type="button" className="what link-btn" onClick={open}>{task.title}</button>
      <span className="meta" />
    </li>
  );
}

/** The month sheet: a month grid with Today and Done. It uses the shared dialog rule (focus in, Tab kept inside, Escape closes). */
function MonthPicker({ selected, today, onPick, onClose }: { selected: string; today: string; onPick: (day: string) => void; onClose: () => void }) {
  const { prefs } = usePrefs();
  const [month, setMonth] = useState(() => dateKey(new Date(dateOf(selected).getFullYear(), dateOf(selected).getMonth(), 1)));
  const first = dateOf(month);
  const lead = weekLead(first, prefs.weekStart);
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  // Days of the neighbouring months fill the first and last weeks, quietly.
  const total = Math.ceil((lead + count) / 7) * 7;
  const cells = Array.from({ length: total }, (_, i) => shift(month, i - lead));
  const heads = weekOrder(prefs.weekStart);
  const move = (by: number) => setMonth(dateKey(new Date(first.getFullYear(), first.getMonth() + by, 1)));
  return (
    <Modal label="Choose a day" onClose={onClose} className="month-sheet">
      <div className="ms-head">
        <button type="button" className="ghost icon" aria-label="Previous month" onClick={() => move(-1)}><Icon name="left" small /></button>
        <b>{MONTHS[first.getMonth()]} {first.getFullYear()}</b>
        <button type="button" className="ghost icon" aria-label="Next month" onClick={() => move(1)}><Icon name="right" small /></button>
      </div>
      <div className="ms-grid" role="grid" aria-label="Days">
        {heads.map((d) => <span key={d} className="ms-dow" aria-hidden="true">{WEEKDAYS[d]!.slice(0, 1)}</span>)}
        {cells.map((d) => (
          <button
            key={d}
            type="button"
            className={[d === selected && "on", d === today && "today", dateOf(d).getMonth() !== first.getMonth() && "quiet"].filter(Boolean).join(" ") || undefined}
            aria-pressed={d === selected}
            aria-label={dayName(d)}
            onClick={() => onPick(d)}
          >
            {dateOf(d).getDate()}
          </button>
        ))}
      </div>
      <div className="dialog-actions">
        <button type="button" className="ghost" onClick={() => { onPick(today); setMonth(dateKey(new Date(dateOf(today).getFullYear(), dateOf(today).getMonth(), 1))); }}>Today</button>
        <button type="button" className="btn" data-autofocus onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}

/**
 * The Calendar on a phone: the title is the month (tap it for a month sheet), the sub line the week and the chosen day, a strip of five
 * days with the chosen one in the middle, and that day's list below. Tap a day to choose it; swipe the strip to move five days, swipe the
 * list to move one; a quiet Today button comes back from any other day. An empty day says "Nothing planned" under its header
 * (Planner Designs p-phone-week, p-cal-day-empty-phone, p-phone-day-nav and p-phone-month-picker).
 */
export function PhoneCalendar({ today }: { today: string }) {
  const ready = usePlannerSelector((state) => state.ready);
  const events = usePlannerSelector((state) => state.events);
  const calendars = usePlannerSelector((state) => state.calendars);
  const tasks = usePlannerSelector((state) => state.tasks);
  const outbox = usePlannerSelector((state) => state.outbox);
  const persistence = usePlannerSelector((state) => state.persistence);
  const ui = useUi();
  const sync = useSyncState();
  const controller = useSyncController();
  const syncNow = useCallback(() => controller?.syncNow(), [controller]);
  const { status: health, retry } = useSyncStatus(outbox.length, sync, syncNow);
  const status = withPersistence(health, persistence);
  const [day, setDay] = useState(today);
  const [picker, setPicker] = useState(false);
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null);
  const [direction, setDirection] = useState<"next" | "previous" | null>(null);

  const strip = useMemo(() => Array.from({ length: 5 }, (_, i) => shift(day, i - 2)), [day]);
  const occurrences = useMemo(() => {
    const visible = new Set(calendars.filter((c) => c.visible).map((c) => c.id));
    return expandEvents(events.filter((e) => visible.has(e.calendarId)), day, day);
  }, [events, calendars, day]);
  /** The days of the strip that have an event: a small dot under the day. */
  const withEvents = useMemo(() => {
    const visible = new Set(calendars.filter((c) => c.visible).map((c) => c.id));
    return new Set(expandEvents(events.filter((e) => visible.has(e.calendarId)), strip[0]!, strip[4]!).map((o) => o.date));
  }, [events, calendars, strip]);
  const dayTasks = useMemo(() => tasks.filter((t) => t.deletedAt === null && t.due !== null && t.due.slice(0, 10) === day), [tasks, day]);

  const go = (to: string) => {
    setDirection(to > day ? "next" : to < day ? "previous" : null);
    setDay(to);
  };
  const swipe = (event: TouchEvent, days: number) => {
    const end = event.changedTouches[0];
    if (!from || !end) return;
    const dx = end.clientX - from.x;
    const dy = end.clientY - from.y;
    setFrom(null);
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy)) return; // a short move, or mostly a scroll
    go(shift(day, dx < 0 ? days : -days));
  };
  const touch = (days: number) => ({
    onTouchStart: (e: TouchEvent) => setFrom({ x: e.touches[0]!.clientX, y: e.touches[0]!.clientY }),
    onTouchEnd: (e: TouchEvent) => swipe(e, days),
  });
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") go(shift(day, -1));
    else if (e.key === "ArrowRight") go(shift(day, 1));
    else return;
    e.preventDefault();
  };

  const key = (o: Occurrence) => (o.allDay ? "" : o.start.slice(11, 16));
  const items = [
    ...occurrences.map((o) => ({ kind: "event" as const, at: key(o), o })),
    ...dayTasks.map((t) => ({ kind: "task" as const, at: t.due!.length > 10 ? t.due!.slice(11, 16) : "99:99", t })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const count = [occurrences.length > 0 && plural(occurrences.length, "event", "events"), dayTasks.length > 0 && plural(dayTasks.length, "task", "tasks")].filter(Boolean).join(" · ");
  const month = MONTHS[dateOf(day).getMonth()]!;
  const sub = `Week ${isoWeek(dateOf(day))} · ${day === today ? "Today" : dayName(day)}${status.kind === "offline" ? " · offline" : ""}`;
  const lastSynced = status.kind === "offline" ? status.lastSynced : null;

  if (!ready) return <div className="empty" role="status">Loading events</div>;

  return (
    <div className="p-cal">
      <div className="p-cal-top">
        <button type="button" className="p-cal-month" aria-haspopup="dialog" onClick={() => setPicker(true)}>{month}<Icon name="down" small /></button>
        {day !== today && <button type="button" className="p-cal-today" onClick={() => go(today)}>Today</button>}
      </div>
      <div className="p-cal-sub">{sub}</div>
      {/* On a phone a synced account has no pill; one appears for a planner that lives here, or when offline or in error. */}
      {status.kind !== "synced" && <div className="p-cal-sync"><SyncLine status={status} onRetry={retry} /></div>}
      <div className="p-strip" role="group" aria-label="Days" onKeyDown={keys} {...touch(5)}>
        {strip.map((d) => (
          <button key={d} type="button" className={["p-day", d === day && "on", d === today && "today"].filter(Boolean).join(" ")} aria-pressed={d === day} aria-current={d === today ? "date" : undefined} aria-label={dayName(d)} onClick={() => go(d)}>
            <span>{WEEKDAYS[dateOf(d).getDay()]!.slice(0, 3)}</span>
            <b>{dateOf(d).getDate()}</b>
            <i className={withEvents.has(d) ? "pd on" : "pd"} style={{ visibility: withEvents.has(d) ? "visible" : "hidden" }} />
          </button>
        ))}
      </div>
      <div className="p-cal-h"><b>{dayName(day)}</b><span>{count}</span></div>
      <div className="pm-list p-cal-list" data-direction={direction ?? undefined} {...touch(1)}>
        {items.length === 0 ? (
          <p className="p-cal-empty t3">Nothing planned</p>
        ) : (
          <VirtualList className="p-cal-rows" items={items} getKey={(item) => item.kind === "event" ? occurrenceKey(item.o) : `task:${item.t.id}`} getRowId={(item) => item.kind === "event" ? item.o.event.id : item.t.id}>
            {(item) => item.kind === "event" ? (
                <li className="p-cal-row" data-row-id={item.o.event.id} data-occurrence-key={occurrenceKey(item.o)}>
                  <span className="time">{item.o.allDay ? "All day" : formatTime(parseDue(item.o.start).date)}</span>
                  <span className="sw" style={{ background: colourOf(calendars, item.o.event) }} aria-hidden="true" />
                  <button type="button" className="what link-btn" onClick={() => ui.openEvent(item.o.event.id, item.o.date, sourceDate(item.o))}>{item.o.event.title}</button>
                  <span className="meta">{phoneEventMeta(item.o)}</span>
                </li>
              ) : (
                <TaskLine task={item.t} />
              )}
          </VirtualList>
        )}
        {lastSynced && (
          <div className="p-cal-last"><b>Last synced</b><span>{formatTime(new Date(lastSynced))}</span></div>
        )}
      </div>
      {picker && <MonthPicker selected={day} today={today} onPick={go} onClose={() => setPicker(false)} />}
    </div>
  );
}
