import { useCallback, useEffect, useLayoutEffect, useRef, useMemo, useState, type ReactNode } from "react";
import { VirtualList } from "../../ui/primitives/VirtualList";
import { coversWindow } from "../../core/planner/coverage";
import { useContentFlags } from "../../lib/contentWidth";
import { useNow } from "../../state/clock";
import { useRouter } from "../../state/router";
import { useUi } from "../../ui/product/UiProvider";
import { useAuth } from "../../state/account";
import { initialsOf } from "../../lib/initials";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";
import { useSlow } from "../../lib/useSlow";
import { projectStats } from "../projects";
import { PageHeader } from "../../ui/primitives/EmptyState";
import { Icon } from "../../ui/primitives/Icon";
import { MONTHS, WEEKDAYS, addDays, dateKey, formatTime, isDueToday, parseDue, startOfDay } from "../../core/planner/dates";
import { daysBetween, lastDayOf, touchesDay } from "../../core/planner/wall";
import { usePlannerSelector } from "../../state/store";
import { usePrefs } from "../../state/prefs";
import { expandEvents, type Occurrence } from "../../core/planner/occurrences";
import { eventMeta } from "../calendar";
import { colourOf } from "../calendar";
import { CurrentTask, EmptyCurrent, InProgress, activeTask, byDue } from "./CurrentTask";
import { groupToday, useComplete } from "../tasks";
import type { Task } from "../../core/planner/types";
import { TodayRow } from "../tasks";
import { SyncLine, useSyncStatus, withPersistence } from "../sync";
import { useSyncController, useSyncState } from "../../state/sync";
import { usePageAction } from "../../ui/product/PageAction";

/** Morning is 05:00 to 11:59, afternoon 12:00 to 17:59 and evening 18:00 to 04:59, by the local clock. */
export function greetingAt(now: Date): string {
  const h = now.getHours();
  return h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 18 ? "Good afternoon" : "Good evening";
}

/** "goal today", "goal tomorrow", "goal Wednesday" (the next six days), "goal 14 Nov"; and backwards: "goal yesterday", the weekday, the date. */
export function goalLabel(goal: string, now: Date): string {
  const date = parseDue(goal).date;
  const diff = Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (diff === 0) return "goal today";
  if (diff === 1) return "goal tomorrow";
  if (diff === -1) return "goal yesterday";
  if (Math.abs(diff) <= 6) return `goal ${WEEKDAYS[date.getDay()]}`;
  return `goal ${date.getDate()} ${MONTHS[date.getMonth()]!.slice(0, 3)}`;
}

/** Shown in place of the lists only when the planner on this device can't be read, which the store does not report yet, so Today does not render it. */
export function TodayError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="error-card today-error" role="alert">
      <span className="error-icon" aria-hidden="true"><Icon name="alert" /></span>
      <div className="error-copy">
        <b>Couldn’t open your planner on this device.</b>
        <p>Nothing was changed. Your other devices still have everything.</p>
        <div className="error-actions"><button type="button" className="btn" onClick={onRetry}>Try again</button></div>
      </div>
    </div>
  );
}

const countWords = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const clock = (iso: string) => formatTime(parseDue(iso).date);

/** A timed event that began before today and ends after it fills the whole day, so it sits in the All day group like a multi-day event. */
const coversDay = (o: Occurrence, day: string) => !o.allDay && o.start.slice(0, 10) < day && lastDayOf(o.start, o.end, false) > day;

function EventRow({ occ, day, at }: { occ: Occurrence; day: string; at?: { index: number; of: number } }) {
  const calendars = usePlannerSelector((state) => state.calendars);
  const ui = useUi();
  const calendar = calendars.find((c) => c.id === occ.event.calendarId);
  // An all-day event names its calendar; a timed one says it is an event, and where.
  const total = daysBetween(occ.date, lastDayOf(occ.start, occ.end, occ.allDay)) + 1;
  // A day of a longer all-day event reads its title, then a muted "day 3 of 4" (Planner Designs v51 p-today-all-day).
  const tiling = occ.allDay && total > 1 ? `day ${daysBetween(occ.date, day) + 1} of ${total}` : null;
  const title = occ.event.title;
  // A timed event that began on an earlier day and is still going reads "Until 06:00" (it sorts as if it began at 00:00); one that begins
  // today and runs past midnight keeps its start and says when it ends.
  const startedEarlier = !occ.allDay && occ.start.slice(0, 10) < day;
  const endsLater = !occ.allDay && lastDayOf(occ.start, occ.end, false) > day;
  const dayWord = (d: string) => (daysBetween(day, d) === 1 ? "tomorrow" : daysBetween(day, d) === -1 ? "yesterday" : `${WEEKDAYS[parseDue(d).date.getDay()]!.slice(0, 3)} ${parseDue(d).date.getDate()} ${MONTHS[parseDue(d).date.getMonth()]!.slice(0, 3)}`);
  const covers = coversDay(occ, day);
  const time = occ.allDay || covers ? "All day" : startedEarlier ? `Until ${clock(occ.end)}` : clock(occ.start);
  // The same rule as the Agenda (Planner Designs v54): the place, or without one the length, never both and no "Event" word; an all-day event names its calendar.
  let meta = occ.allDay ? (calendar?.name ?? "") : eventMeta(occ);
  const range = (d: string) => `${WEEKDAYS[parseDue(d).date.getDay()]!.slice(0, 3)} ${parseDue(d).date.getDate()} ${MONTHS[parseDue(d).date.getMonth()]!.slice(0, 3)}`;
  if (covers) meta = `${range(occ.start.slice(0, 10))} – ${range(lastDayOf(occ.start, occ.end, false))}`;
  else if (startedEarlier) meta = `Started ${dayWord(occ.start.slice(0, 10))} ${clock(occ.start)}`;
  else if (endsLater) {
    // One day on: "Until 06:00 tomorrow"; further: "Until Fri 13 Nov 06:00".
    const last = lastDayOf(occ.start, occ.end, false);
    meta = daysBetween(day, last) === 1 ? `Until ${clock(occ.end)} tomorrow` : `Until ${range(last)} ${clock(occ.end)}`;
  }
  return (
    <li className="row" data-row-id={occ.event.id} {...(at ? { "aria-posinset": at.index + 1, "aria-setsize": at.of } : {})}>
      <span className="time">{time}</span>
      <span className="sw" style={{ background: colourOf(calendars, occ.event) }} aria-hidden="true" />
      <button type="button" className="what link-btn" onClick={() => ui.openEvent(occ.event.id, occ.date)}>{title}{tiling && <span className="t3"> · {tiling}</span>}</button>
      <span className="meta">{meta}</span>
    </li>
  );
}

type Entry = { kind: "task"; task: Task } | { kind: "event"; occ: Occurrence };

/** Timed events and tasks together in time order, then the day's tasks with no time, then finished ones. */
function inTimeOrder(entries: Entry[], day: string): Entry[] {
  const rank = (e: Entry): [number, string] => {
    // An event still going from an earlier day sorts as if it began at 00:00.
    if (e.kind === "event") return [0, e.occ.start.slice(0, 10) < day ? "00:00" : e.occ.start.slice(11, 16)];
    if (e.task.done) return [2, ""];
    return e.task.due && e.task.due.length > 10 ? [0, e.task.due.slice(11, 16)] : [1, ""];
  };
  return [...entries].sort((a, b) => {
    const [ra, ta] = rank(a);
    const [rb, tb] = rank(b);
    return ra - rb || ta.localeCompare(tb);
  });
}

/** What the week column says of one day: the one item by name (an event with its time), or the counts. */
function dayLabel(tasks: Task[], events: Occurrence[], day: string): ReactNode {
  const total = tasks.length + events.length;
  if (total === 0) return "Nothing planned";
  if (total === 1) {
    if (tasks[0]) return tasks[0].title;
    const o = events[0]!;
    if (!o.allDay) return `${o.event.title} ${formatTime(parseDue(o.start).date)}`;
    // One day of a longer all-day event: its title and a muted "day 4 of 4".
    const last = lastDayOf(o.start, o.end, true);
    const length = daysBetween(o.date, last) + 1;
    return length > 1 ? (
      <>
        {o.event.title}
        <span className="t3"> · day {daysBetween(o.date, day) + 1} of {length}</span>
      </>
    ) : (
      o.event.title
    );
  }
  return [tasks.length > 0 && countWords(tasks.length, "task", "tasks"), events.length > 0 && countWords(events.length, "event", "events")].filter(Boolean).join(" · ");
}

export function TodayPage() {
  const tasks = usePlannerSelector((state) => state.tasks);
  const outbox = usePlannerSelector((state) => state.outbox);
  const persistence = usePlannerSelector((state) => state.persistence);
  const events = usePlannerSelector((state) => state.events);
  const calendars = usePlannerSelector((state) => state.calendars);
  const projects = usePlannerSelector((state) => state.projects);
  const ready = usePlannerSelector((state) => state.ready);
  const ui = useUi();
  const { navigate } = useRouter();
  const auth = useAuth();
  const phone = useMediaQuery(PHONE_QUERY);
  const { narrow, tight } = useContentFlags();
  const [weekOpen, setWeekOpen] = useState(false);
  const clockNow = useNow();
  // Everything below reads the day and the time to the minute, so the page is worked out once a minute, not on every render (the
  // rows of a long list arrive a frame at a time, and each step renders again).
  const minute = Math.floor(clockNow.getTime() / 60_000);
  const now = useMemo(() => new Date(minute * 60_000), [minute]);
  const covered = usePlannerSelector((state) => coversWindow(state, "today", dateKey(now), dateKey(addDays(now, 6))));
  const waiting = useMemo(() => {
    const latest = new Map<string, string>();
    for (const e of outbox) if (e.type === "task") latest.set(e.id, e.updatedAt);
    return [...latest].flatMap(([id, at]) => {
      const task = tasks.find((t) => t.id === id);
      return task ? [{ id, label: task.title, at }] : [];
    });
  }, [outbox, tasks]);
  const sync = useSyncState();
  const controller = useSyncController();
  const syncNow = useCallback(() => controller?.syncNow(), [controller]);
  const { status: health, retry } = useSyncStatus(outbox.length, sync, syncNow);
  const status = withPersistence(health, persistence);
  const { prefs } = usePrefs();
  const g = useMemo(() => groupToday(tasks, now, prefs.weekStart), [tasks, now, prefs.weekStart]);
  const openCovered = usePlannerSelector(s => s.ready || !!s.coverage?.openTasks);
  const skeleton = useSlow(!covered || !openCovered);
  const active = useMemo(() => openCovered ? tasks.filter(activeTask).sort(byDue) : [], [tasks, openCovered]);
  const current = active.find(t => t.id === ui.todaySelection) ?? active[0];
  const project = projects.find(p => p.id === current?.projectId);
  const overdue = active.length ? g.overdue.filter(t => !activeTask(t)) : g.overdue;
  const stacked = narrow || phone;
  const completeTask = useComplete();
  const focusAfter = useRef(false);
  const columns = useRef<HTMLDivElement>(null);
  const complete = (task: Task) => {
    focusAfter.current = true;
    completeTask(task, true);
    if (task === current && active.length > 1) {
      const next = active[(active.indexOf(task) + 1) % active.length]!;
      ui.selectToday(next.id);
    }
  };
  useEffect(() => {
    if (openCovered && ui.todaySelection && !active.some(t => t.id === ui.todaySelection)) ui.selectToday(null);
  }, [active, openCovered, ui]);
  useLayoutEffect(() => {
    if (!focusAfter.current) return;
    const target = columns.current?.querySelector<HTMLElement>(".active-row button[aria-current], .today-heading");
    if (target) target.focus();
    else {
      const heading = columns.current?.parentElement?.querySelector("h1");
      if (heading) { heading.tabIndex = -1; heading.focus(); }
    }
    focusAfter.current = false;
  }, [tasks, current]);
  const placeholder = skeleton && <div className="today-card" aria-busy="true"><span className="skel" /></div>;

  const shownEvents = useMemo(() => {
    const visible = new Set(calendars.filter((c) => c.visible).map((c) => c.id));
    return events.filter((e) => visible.has(e.calendarId));
  }, [events, calendars]);
  const key = dateKey(now);
  const todayEvents = useMemo(() => expandEvents(shownEvents, key, key), [shownEvents, key]);
  // By start, then a multi-day event before a single-day one, then by title.
  const allDay = useMemo(() => {
    const span = (o: Occurrence) => daysBetween(o.date, lastDayOf(o.start, o.end, o.allDay));
    return todayEvents.filter((o) => o.allDay || coversDay(o, key)).sort((a, b) => a.start.localeCompare(b.start) || Number(span(b) > 0) - Number(span(a) > 0) || a.event.title.localeCompare(b.event.title));
  }, [todayEvents, key]);
  const entries = useMemo(
    () => inTimeOrder([...g.today.filter(t => !openCovered || !activeTask(t)).map((task): Entry => ({ kind: "task", task })), ...todayEvents.filter((o) => !o.allDay && !coversDay(o, key)).map((occ): Entry => ({ kind: "event", occ }))], key),
    [g.today, todayEvents, key, openCovered],
  );

  const weekEvents = useMemo(() => expandEvents(shownEvents, dateKey(g.week[0]!.date), dateKey(g.week.at(-1)!.date)), [shownEvents, g.week]);
  const week = useMemo(
    () =>
      g.week.map(({ date, tasks: due }) => {
        const k = dateKey(date);
        const evs = weekEvents.filter((o) => touchesDay(o, k));
        return { date, key: k, label: dayLabel(due, evs, k), total: due.length + evs.length };
      }),
    [g.week, weekEvents],
  );
  const comingUp = week.reduce((n, d) => n + d.total, 0);

  // Up to three projects with a goal in the next 30 days, nearest first; none, and Progress is not shown.
  const progress = useMemo(() => {
    const last = dateKey(addDays(startOfDay(now), 30));
    return projects
      .filter((p) => !p.archived && p.goal !== null && p.goal.slice(0, 10) >= key && p.goal.slice(0, 10) <= last)
      .sort((a, b) => a.goal!.localeCompare(b.goal!))
      .slice(0, 3)
      .map((p) => ({ project: p, percent: projectStats(tasks, p.id).percent }));
  }, [projects, tasks, now, key]);

  const todayOpen = g.today.filter((t) => !t.done).length;
  // The header counts everything scheduled or due today, done included, and a task whose time has already passed today is still today's.
  const lateToday = g.overdue.filter((t) => isDueToday(t.due!, now)).length;
  const todayTasks = g.today.length + lateToday;
  // The Today number is what is still to come: an event that has ended no longer counts.
  const eventsToCome = todayEvents.filter((o) => o.allDay || parseDue(o.end).date.getTime() > now.getTime()).length;
  const itemCount = todayEvents.length + todayTasks;
  const dayName = WEEKDAYS[now.getDay()]!;
  // A plain greeting for every account: an account has only its email address, so no name is shown (Planner Designs v73 today).
  const title = phone ? "Today" : greetingAt(now);
  // The header counts everything scheduled or due today, done included.
  const summary =
    itemCount === 0
      ? "nothing planned"
      : phone
        ? countWords(itemCount, "item", "items")
        : [todayEvents.length > 0 && countWords(todayEvents.length, "event", "events"), todayTasks > 0 && countWords(todayTasks, "task", "tasks")].filter(Boolean).join(", ");
  /** Whole days late, or undefined for a task that is only late today. */
  const lateDays = (due: string) => {
    const days = Math.round((startOfDay(now).getTime() - startOfDay(new Date(due.slice(0, 10) + "T00:00")).getTime()) / 86_400_000);
    return days >= 1 ? days : undefined;
  };
  const empty = overdue.length === 0 && entries.length === 0 && allDay.length === 0;
  const card = !openCovered ? placeholder : current ?
    <CurrentTask key={current.id} current={current} complete={complete} now={now} phone={phone} goal={project?.goal ? goalLabel(project.goal, now) : ""} />
    : !empty && <EmptyCurrent />;
  const dateLabel = `${dayName.slice(0, 3)} ${now.getDate()} ${MONTHS[now.getMonth()]!.slice(0, 3)}`;
  // "All day" and "Until 06:00" do not fit the 44 px base column: widen it to 76 px for the whole day when either is drawn.
  const wideTime = allDay.length > 0 || todayEvents.some((o) => !o.allDay && o.start.slice(0, 10) < key);
  // On desktop the shell's top-row action is the Today page's one ink CTA; the phone keeps its own New task pill in the header.
  usePageAction(phone ? null : { label: "New task", icon: "plus", onClick: ui.openNewTask, disabled: !ready || !covered });

  // Only while the device is offline do rows say their change has not left it (as the designs draw it).
  const unsynced = new Set(status.kind === "offline" ? waiting.map((w) => w.id) : []);
  const weekList = (
    <ul aria-label="The week at a glance">
      {week.map((d) => (
        <li className="kv wk" key={d.key}>
          <span>{WEEKDAYS[d.date.getDay()]!.slice(0, 3)} {d.date.getDate()}</span>
          <b className={d.total === 0 ? "t3" : undefined}>{d.label}</b>
        </li>
      ))}
    </ul>
  );

  const loadingRows = (n: number) => {
    const widths = ["calc(var(--sp-220) + var(--sp-20))", "var(--sp-180)", "var(--sp-220)", "var(--sp-160)", "var(--sp-200)", "var(--sp-180)"];
    const metas = ["var(--sp-56)", "calc(var(--sp-32) + var(--sp-8))", "var(--sp-60)", "var(--sp-48)", "calc(var(--sp-36) + var(--sp-2))", "var(--sp-60)"];
    return Array.from({ length: n }, (_, i) => (
      <li className="row sk-row" key={i}>
        <span className="time"><span className="skel" style={{ width: "calc(var(--sp-24) + var(--sp-2))", height: "var(--sp-8)" }} /></span>
        <span className="skel dot" aria-hidden="true" />
        <span className="what"><span className="skel" style={{ width: widths[i % widths.length] }} /></span>
        <span className="meta"><span className="skel" style={{ width: metas[i % metas.length], height: "var(--sp-8)" }} /></span>
      </li>
    ));
  };

  if (!covered && persistence.status === "failed") return <TodayError onRetry={() => window.location.reload()} />;
  if (!covered) {
    return (
      <>
        <PageHeader className="today-head" title={title} sub={skeleton ? <span className="skel" style={{ width: "calc(var(--sp-200) - var(--sp-10))" }} /> : undefined}>
          {skeleton && <span role="status" className="t3"><span className="spin" aria-hidden="true" />Loading today</span>}
          {phone && <button type="button" className="btn" disabled><Icon name="plus" small />New task</button>}
        </PageHeader>
        <div className="grid4 today-stats">
          {["Today", "Overdue", "Coming up", "Done today"].map((l) => (
            <div className="stat" key={l}><small>{l}</small><b>{skeleton ? <span className="skel" /> : "\u00a0"}</b></div>
          ))}
        </div>
        <div className="cols today-cols">
          <div className="blk" aria-busy="true"><div className="bh"><b>Today</b><span></span></div>{skeleton && <ul>{loadingRows(6)}</ul>}</div>
          {placeholder}
          <div className="blk aside">
            <div className="bh"><b>Next 7 days</b><span></span></div>
          {skeleton && Array.from({ length: 5 }, (_, i) => (
            <div className="kv wk" key={i}>
              <span><span className="skel" style={{ width: "calc(var(--sp-24) + var(--sp-2))", height: "var(--sp-8)" }} /></span>
              <b style={{ display: "flex", justifyContent: "flex-end" }}><span className="skel" style={{ width: "var(--sp-110)", height: "var(--sp-8)" }} /></b>
            </div>
          ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader className="today-head" title={title} sub={`${tight ? dateLabel : `${dayName} ${now.getDate()} ${MONTHS[now.getMonth()]}`} · ${status.kind === "offline" ? "offline" : summary}`}>
        {phone && status.kind !== "synced" && <SyncLine status={status} onRetry={retry} waiting={waiting} />}
        {phone && (
          <button type="button" className="avatar menu-btn" aria-label="Menu" aria-haspopup="dialog" onClick={ui.openMenu}>
            {initialsOf(auth?.session?.name, auth?.session?.email)}
          </button>
        )}
        {phone && (
          <button type="button" className="btn" disabled={!ready} onClick={() => ui.openNewTask()}>
            <Icon name="plus" small />
            New task
          </button>
        )}
      </PageHeader>

      <div className="grid4 today-stats">
        <div className="stat"><small>Today</small><b>{todayOpen + eventsToCome}</b></div>
        <div className="stat"><small>Overdue</small><b style={g.overdue.length > 0 ? { color: "var(--amber-text)" } : undefined}>{g.overdue.length}</b></div>
        <div className="stat"><small>Coming up</small><b>{comingUp}</b></div>
        <div className="stat"><small>Done today</small><b>{g.doneToday}</b></div>
      </div>

      <span className="sr-only" aria-live="polite">{current && `Showing ${current.title}`}</span>
      <div className={wideTime ? "cols today-cols wide-time" : "cols today-cols"} ref={columns}>
        {stacked && card}
        <div className="blk today-plan">
          {current && <InProgress tasks={active} current={current} complete={complete} unsynced={unsynced} />}
          {(!phone || current) && <div className="bh">
            <b role="heading" aria-level={2} className="today-heading" tabIndex={-1}>Today</b>
            {!phone && <span>{dateLabel}</span>}
          </div>}
          {empty ? (
            <div className="empty">
              <h2>{phone ? "A clear day" : "Nothing planned today"}</h2>
              <p>{phone ? "No events or tasks today. Add one, or look at the week." : "No events or tasks. Add one, or look at the week."}</p>
              {phone ? (
                <div className="empty-actions">
                  <button type="button" className="ghost lg" onClick={() => navigate("/calendar")}>Open the week</button>
                  <button type="button" className="btn lg" onClick={() => ui.openNewTask()}><Icon name="plus" small />Add a task</button>
                </div>
              ) : (
                <button type="button" className="ghost" onClick={() => ui.openNewTask()}><Icon name="plus" small />Add a task</button>
              )}
            </div>
          ) : (
            <div className="today-list">
              {allDay.length > 0 && (
                <>
                  <div className="bh" style={{ paddingTop: "var(--sp-2)" }}><b>All day</b><span>{allDay.length}</span></div>
                  <VirtualList estimateSize={44} items={allDay} getKey={(occ) => `event:${occ.event.id}:${occ.date}`} getRowId={(occ) => occ.event.id}>
                    {(occ) => <EventRow occ={occ} day={key} />}
                  </VirtualList>
                  {entries.length > 0 && <div className="bh" style={{ paddingTop: "var(--sp-10)" }}><b>Timed</b><span></span></div>}
                </>
              )}
              {entries.length > 0 && <VirtualList estimateSize={44} items={entries} getKey={(e) => e.kind === "task" ? `task:${e.task.id}` : `event:${e.occ.event.id}:${e.occ.date}`} getRowId={(e) => e.kind === "task" ? e.task.id : e.occ.event.id}>
                {(e, i) => e.kind === "task" ? <TodayRow task={e.task} unsynced={unsynced.has(e.task.id)} at={entries.length > 40 ? { index: i, of: entries.length } : undefined} /> : <EventRow occ={e.occ} day={key} at={entries.length > 40 ? { index: i, of: entries.length } : undefined} />}
              </VirtualList>}
              {overdue.length > 0 && (
                <>
                  <div className="bh" style={{ paddingTop: allDay.length > 0 ? "var(--sp-12)" : "var(--sp-16)" }}>
                    <b className="amber">Overdue</b>
                    <span>{overdue.length}</span>
                  </div>
                  <VirtualList estimateSize={44} items={overdue} getKey={(t) => `task:${t.id}`} getRowId={(t) => t.id}>
                    {(t, i) => <TodayRow task={t} unsynced={unsynced.has(t.id)} late={lateDays(t.due!)} quietLate={phone} at={overdue.length > 40 ? { index: i, of: overdue.length } : undefined} />}
                  </VirtualList>
                </>
              )}
            </div>
          )}
          {phone && (
            <div className="week-fold">
              <button type="button" className="kv link-btn" aria-expanded={weekOpen} onClick={() => setWeekOpen(!weekOpen)}>
                <span>Next 7 days</span>
                <b>{countWords(comingUp, "item", "items")} <Icon name={weekOpen ? "down" : "right"} small /></b>
              </button>
              {weekOpen && weekList}
            </div>
          )}
        </div>

        {!stacked && card}
        {!phone && (
        <div className="blk aside">
          <div className="bh"><b>Next 7 days</b><span></span></div>
          {weekList}
          {progress.length > 0 && (ready ? (
            <>
              <div className="bh" style={{ paddingTop: "var(--sp-16)" }}><b>Progress</b><span></span></div>
              {progress.map(({ project, percent }) => (
                <div key={project.id}>
                  <div className="kv"><span>{project.name}</span><b>{percent}% · {goalLabel(project.goal!, now)}</b></div>
                  <div className="meter" role="progressbar" aria-label={`${project.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
                </div>
              ))}
            </>
          ) : <div className="bh" aria-busy="true"><b>Progress</b><span className="skel" /></div>)}
        </div>
        )}
      </div>
    </>
  );
}
