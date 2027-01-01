import { useState } from "react";
import { activityOf } from "../../core/planner/activity";
import type { DayLedger } from "../../core/planner/dayLedger";
import { addDays, dateKey, makeDue } from "../../core/planner/dates";
import { expandEvents, occurrenceKey } from "../../core/planner/occurrences";
import { wallMinutes } from "../../core/planner/wall";
import { useMinute } from "../../state/clock";
import { usePlannerSelector } from "../../state/store";
import { reminderTime, type Plan } from "./ProposalCard";
import { Icon } from "../../ui/primitives/Icon";
import type { useEngineering } from "../../state/engineeringLink";
import { LedgerList, OutsidePlan, EngineeringNotice } from "../progress";
import { ActivityList } from "./ActivityList";

export function AssistantDayPanel({ ledger, plan, app, close }: {
  ledger: DayLedger; plan?: Plan; app: ReturnType<typeof useEngineering>; close?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [activity, setActivity] = useState(false);
  const groups = activityOf(app.snapshot?.items ?? [], app.links);
  const now = useMinute();
  const events = usePlannerSelector(s => s.events);
  const calendars = usePlannerSelector(s => s.calendars);
  const visible = new Set(calendars.filter(c => c.visible).map(c => c.id));
  const upcoming = expandEvents(events.filter(e => visible.has(e.calendarId)), ledger.day, ledger.day)
    .filter(e => !e.allDay && e.end > makeDue(now, true));
  const summary = `${ledger.done} of ${ledger.planned} done · ${ledger.left} left`;
  return (
    <aside className="ap-day" onKeyDown={e => {
      if (close && e.key === "Escape") { e.stopPropagation(); close(); }
    }} aria-label={activity ? "Activity" : "Today"}>
      {close && <button autoFocus className="ghost ap-close" aria-label="Close panel" onClick={close}><Icon name="x" /></button>}
      <div className="ap-day-tabs" role="group" aria-label="Side panel">
        <button aria-pressed={!activity} onClick={() => setActivity(false)}>Today</button>
        <button aria-pressed={activity} onClick={() => setActivity(true)}>
          Activity{groups.needsYou.length > 0 && <>{" "}<span className="ap-activity-count">{groups.needsYou.length}</span>{" "}<span className="sr-only">waiting for you</span></>}
        </button>
      </div>
      <div className="ap-summary">
        {summary}
        {!close && <button aria-label={summary} aria-expanded={open} onClick={() => setOpen(!open)} />}
      </div>
      <div className="ap-details">
        <EngineeringNotice app={app} />
        {activity ? <ActivityList status={app.status} projects={app.snapshot?.projects ?? []} {...groups} /> : <>
          <LedgerList app={app} compact title="Still to come" rows={ledger.rows.filter(r => r.state !== "done")}
            before={upcoming.map(e => <div className="ap-line" key={occurrenceKey(e)}>
              <small>{e.start.slice(11)}</small><span>{e.event.title}</span><small>{wallMinutes(e.end) - wallMinutes(e.start)} min</small>
            </div>)} />
          {plan?.state === "open" && plan.value.day === dateKey(addDays(now, 1)) && <>
            <h2 className="ledger-heading">Tomorrow <small>Not saved</small></h2>
            {plan.value.rows.map(r => <div className="ap-line" key={r.id}>
              <small>{r.due?.slice(11) || "Any"}</small><span>{r.title}</span><small>{reminderTime(r)}</small>
            </div>)}
          </>}
          <LedgerList app={app} compact title="Done" rows={ledger.rows.filter(r => r.state === "done")} />
          <OutsidePlan app={app} compact day={ledger.day} rows={ledger.unplannedDone} />
        </>}
      </div>
    </aside>
  );
}
