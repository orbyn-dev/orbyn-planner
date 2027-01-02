import { useState, type KeyboardEvent } from "react";
import { useUi } from "../../ui/product/UiProvider";
import { addDays, dateKey, dateOf, WEEKDAYS, weekOrder, type WeekStart } from "../../core/planner/dates";
import { touchesDay } from "../../core/planner/wall";
import { usePlannerSelector } from "../../state/store";
import { occurrenceKey, sourceDate, type Occurrence } from "../../core/planner/occurrences";
import { colourOf } from "./presentation";
import { useContentFlags } from "../../lib/contentWidth";

const MAX_CHIPS = 3;

export function MonthView({ days, anchor, occurrences, today, weekStart, onDay }: {
  days: string[];
  anchor: string;
  occurrences: Occurrence[];
  today: string;
  weekStart: WeekStart;
  onDay: (day: string) => void;
}) {
  const calendars = usePlannerSelector((state) => state.calendars);
  const ui = useUi();
  // Under 670 px a cell is under 90 px wide: up to three colour dots and "+n" replace the text chips (Planner Designs v69 p-narrow-month-480).
  const { dots } = useContentFlags();
  const month = dateOf(anchor).getMonth();
  const order = weekOrder(weekStart);
  /** The days after the month's last day are drawn as empty cells: only the days before the first one show their numbers (Planner Designs v49 calendar-month). */
  const lastOfMonth = dateKey(new Date(dateOf(anchor).getFullYear(), month + 1, 0));
  // Hide a sixth week that falls wholly in the next month.
  const shownDays = days.slice(0, 35).concat(dateOf(days[35]!).getMonth() === month ? days.slice(35) : []);

  // One day takes the Tab stop; the arrow keys move between days.
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const stop = shownDays.includes(focusDay ?? "") ? focusDay! : shownDays.includes(today) ? today : shownDays.find((d) => dateOf(d).getMonth() === month)!;

  const onKey = (event: KeyboardEvent<HTMLDivElement>, day: string) => {
    if (event.target !== event.currentTarget) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const next = dateKey(addDays(dateOf(day), step));
      if (shownDays.includes(next) && next <= lastOfMonth) {
        setFocusDay(next);
        event.currentTarget.parentElement?.parentElement?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus();
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      ui.openNewEvent(day);
    }
  };

  const weeks = Array.from({ length: shownDays.length / 7 }, (_, i) => shownDays.slice(i * 7, i * 7 + 7));

  return (
    <div className="cv-month" role="grid" aria-label="Month">
      <div className="cv-mhead" role="row">
        {order.map((d) => (
          <span role="columnheader" className="cv-mh" key={d}>{WEEKDAYS[d]!.slice(0, 3)}</span>
        ))}
      </div>
      <div className="cv-mgrid">
        {weeks.map((week) => (
          <div role="row" className="month-row" key={week[0]}>
            {week.map((day) => {
              const date = dateOf(day);
              const inMonth = date.getMonth() === month;
              if (day > lastOfMonth) return <div className="cv-md after" role="gridcell" aria-hidden="true" key={day} />;
              const here = occurrences.filter((o) => touchesDay(o, day));
              const classes = ["cv-md", day === today ? "today" : "", inMonth ? "" : "out", dots && ui.dayKey === day ? "sel" : ""].filter(Boolean).join(" ");
              return (
                <div
                  className={classes}
                  role="gridcell"
                  key={day}
                  data-day={day}
                  tabIndex={day === stop ? 0 : -1}
                  aria-label={`${WEEKDAYS[date.getDay()]} ${date.getDate()}. Enter adds an event.`}
                  onFocus={(e) => e.target === e.currentTarget && setFocusDay(day)}
                  onKeyDown={(e) => onKey(e, day)}
                  onClick={dots ? () => ui.openDay(day) : undefined}
                >
                  <button type="button" className="cv-n n" aria-label={`${date.getDate()} ${WEEKDAYS[date.getDay()]}`} onClick={() => onDay(day)}>{date.getDate()}</button>
                  {dots ? (
                    here.length > 0 && (
                      <span className="dots" aria-hidden="true">
                        {here.slice(0, MAX_CHIPS).map((o) => (
                          <i key={`${occurrenceKey(o)}-${day}`} style={{ background: colourOf(calendars, o.event) }} />
                        ))}
                        {here.length > MAX_CHIPS && <em>+{here.length - MAX_CHIPS}</em>}
                      </span>
                    )
                  ) : (
                    <>
                    {here.slice(0, MAX_CHIPS).map((o) => (
                      <button key={`${occurrenceKey(o)}-${day}`} type="button" data-row-id={o.event.id} data-occurrence-key={occurrenceKey(o)} className="cv-mchip" onClick={() => ui.openEvent(o.event.id, o.date, sourceDate(o))}>
                        <span className="sw" style={{ background: colourOf(calendars, o.event) }} aria-hidden="true" />
                        <span className="cv-mtitle">{o.event.title}</span>
                      </button>
                    ))}
                    {here.length > MAX_CHIPS && (
                      <button type="button" className="cv-mmore" onClick={() => onDay(day)}>+{here.length - MAX_CHIPS} more</button>
                    )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
