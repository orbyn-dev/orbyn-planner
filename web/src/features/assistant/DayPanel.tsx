import { useState } from "react";
import type { DayLedger } from "../../core/planner/dayLedger";
import { addDays, dateKey, makeDue } from "../../core/planner/dates";
import { expandEvents, occurrenceKey } from "../../core/planner/occurrences";
import { wallMinutes } from "../../core/planner/wall";
import { useMinute } from "../../state/clock";
import { usePlannerSelector } from "../../state/store";
import { reminderTime, type Plan } from "./ProposalCard";
import { LedgerList } from "../progress";

export function AssistantDayPanel({ ledger, plan }: { ledger: DayLedger; plan?: Plan }) {
  const [open, setOpen] = useState(false);
  const now = useMinute();
  const events = usePlannerSelector(s => s.events);
  const calendars = usePlannerSelector(s => s.calendars);
  const visible = new Set(calendars.filter(c => c.visible).map(c => c.id));
  const upcoming = expandEvents(events.filter(e => visible.has(e.calendarId)), ledger.day, ledger.day)
    .filter(e => !e.allDay && e.end > makeDue(now, true));
  const summary = `${ledger.done} of ${ledger.planned} done · ${ledger.left} left`;
  return (
    <aside className="ap-day" aria-label="Today">
      <h2>Today</h2>
      <div className="ap-summary">
        {summary}
        <button aria-label={summary} aria-expanded={open} onClick={() => setOpen(!open)} />
      </div>
      <div className="ap-details">
        <LedgerList compact title="Still to come" rows={ledger.rows.filter(r => r.state !== "done")}
          before={upcoming.map(e => <div className="ap-line" key={occurrenceKey(e)}>
            <small>{e.start.slice(11)}</small><span>{e.event.title}</span><small>{wallMinutes(e.end) - wallMinutes(e.start)} min</small>
          </div>)} />
        {plan?.state === "open" && plan.value.day === dateKey(addDays(now, 1)) && <>
          <h2 className="ledger-heading">Tomorrow <small>Not saved</small></h2>
          {plan.value.rows.map(r => <div className="ap-line" key={r.id}>
            <small>{r.due?.slice(11) || "Any"}</small><span>{r.title}</span><small>{reminderTime(r)}</small>
          </div>)}
        </>}
        <LedgerList compact title="Done" rows={ledger.rows.filter(r => r.state === "done")} />
        <LedgerList compact title="Finished, not planned" rows={ledger.unplannedDone} />
      </div>
    </aside>
  );
}
