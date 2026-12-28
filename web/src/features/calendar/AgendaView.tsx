import { useUi } from "../../ui/product/UiProvider";
import { VirtualList } from "../../ui/primitives/VirtualList";
import { dateOf, formatTime, parseDue, shortDay } from "../../core/planner/dates";
import { touchesDay } from "../../core/planner/wall";
import { usePlannerSelector } from "../../state/store";
import { matchesOccurrence, occurrenceKey, sourceDate, type Occurrence } from "../../core/planner/occurrences";
import { colourOf, eventMeta } from "./presentation";
export { eventMeta } from "./presentation";

/** The next seven days as day groups, empty days left out (nf-cal-agenda). A 44 px row carries the time, a calendar dot, the title and the place or length. */
export function AgendaView({ days, occurrences, today, compact = false }: { days: string[]; occurrences: Occurrence[]; today: string; /** Beside the event panel: 40 px rows and tighter padding (nf-cal-event-panel). */ compact?: boolean }) {
  const calendars = usePlannerSelector((state) => state.calendars);
  const ui = useUi();
  const groups = days
    .map((day) => ({ day, items: occurrences.filter((o) => touchesDay(o, day)) }))
    .filter((g) => g.items.length > 0);

  if (groups.length === 0) {
    return <div className="cv-empty"><b>Nothing coming up</b></div>;
  }
  return (
    <div className={compact ? "cv-agenda compact" : "cv-agenda"}>
      {groups.map((g) => (
        <section key={g.day} className="cv-grp" aria-label={g.day === today ? "Today" : shortDay(dateOf(g.day))}>
          <div className="cv-gh">{g.day === today ? `Today · ${shortDay(dateOf(g.day))}` : shortDay(dateOf(g.day))}</div>
          <VirtualList className="cv-arows agenda-rows" totalCount={groups.reduce((n, group) => n + group.items.length, 0)} items={g.items} getKey={occurrenceKey}>
            {(o) => {
              const meta = eventMeta(o);
              const on = matchesOccurrence(o, ui.eventKey);
              return (
                <li className={on ? "cv-arow on" : "cv-arow"} data-row-id={o.event.id} data-occurrence-key={occurrenceKey(o)}>
                  <span className="cv-atime">{o.allDay ? "All day" : formatTime(parseDue(o.start).date)}</span>
                  <span className="cv-adot" style={{ background: colourOf(calendars, o.event) }} aria-hidden="true" />
                  <button type="button" className="cv-atitle link-btn" onClick={() => ui.openEvent(o.event.id, o.date, sourceDate(o))}>{o.event.title}</button>
                  <span className="cv-ameta meta">{meta}</span>
                </li>
              );
            }}
          </VirtualList>
        </section>
      ))}
    </div>
  );
}
