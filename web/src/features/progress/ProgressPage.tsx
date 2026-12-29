import { useState } from "react";
import { formatTime, MONTHS, WEEKDAYS } from "../../core/planner/dates";
import type { DayLedger, LedgerRow } from "../../core/planner/dayLedger";
import { useMinute } from "../../state/clock";
import { useDayPlan } from "../../state/dayPlan";
import { usePlannerSelector } from "../../state/store";
import { useUi } from "../../ui/product/UiProvider";
import { LedgerList } from "./LedgerList";
import { WeekTable } from "./WeekTable";

function Counts({ planned, done }: { planned: number; done: number }) {
  return (
    <>
      <div className="progress-counts">
        <h2><strong>{planned}</strong> Planned</h2>
        <h2><strong>{done}</strong> Done</h2>
        <h2><strong>{planned - done}</strong> Left</h2>
      </div>
      <div className="progress-marks" aria-hidden="true">
        {Array.from({ length: planned }, (_, i) => <i key={i} className={i < done ? "filled" : undefined} />)}
      </div>
    </>
  );
}

function TodayLedger({ ledger }: { ledger: DayLedger }) {
  const ui = useUi();
  const projects = usePlannerSelector((state) => state.projects);
  // undefined selects All, null selects No project.
  const [filter, setFilter] = useState<string | null>();
  const ids = new Set([...ledger.rows, ...ledger.unplannedDone].map((row) => row.projectId));
  const selected = filter !== undefined && ids.has(filter) ? filter : undefined;
  const matches = (row: LedgerRow) => selected === undefined || row.projectId === selected;
  const rows = ledger.rows.filter(matches);
  const done = rows.filter((row) => row.state === "done");
  const chip = (id: string | null | undefined, label: string) => (
    <button key={id ?? label} type="button" aria-pressed={selected === id} onClick={() => setFilter(id)}>{label}</button>
  );
  return (
    <>
      {ids.size > 0 && (
        <div className="progress-filters">
          {chip(undefined, "All")}
          {projects.filter((p) => ids.has(p.id)).map((p) => chip(p.id, p.name))}
          {ids.has(null) && chip(null, "No project")}
        </div>
      )}
      {ledger.planned === 0 ? (
        <div className="pg-empty">
          <h2>Nothing planned today</h2>
          <button type="button" className="btn" onClick={() => ui.openNewTask({ due: ledger.day })}>Add a task</button>
        </div>
      ) : (
        <>
          <Counts planned={rows.length} done={done.length} />
          <LedgerList title="Left" rows={rows.filter((row) => row.state !== "done")} />
          <LedgerList title="Done" rows={done} />
        </>
      )}
      <LedgerList title="Finished, not planned" rows={ledger.unplannedDone.filter(matches)} />
    </>
  );
}

export function ProgressPage() {
  const [weekly, setWeekly] = useState(false);
  const { ledger, week } = useDayPlan();
  const now = useMinute();
  if (!ledger) return null;
  const date = `${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
  return (
    <div className="pg progress-page">
      <header>
        <div>
          <h1>Progress</h1>
          <small>{weekly ? "Last 7 days, all projects" : date}, updated {formatTime(now)}</small>
        </div>
        <div className="progress-switch">
          <button type="button" aria-pressed={!weekly} onClick={() => setWeekly(false)}>Today</button>
          <button type="button" aria-pressed={weekly} onClick={() => setWeekly(true)}>Week</button>
        </div>
      </header>
      <div className="progress-content">
        {weekly ? (
          <>
            <Counts planned={week.reduce((sum, d) => sum + (d.planned ?? 0), 0)} done={week.reduce((sum, d) => sum + (d.done ?? 0), 0)} />
            <WeekTable days={week} />
          </>
        ) : <TodayLedger key={ledger.day} ledger={ledger} />}
      </div>
    </div>
  );
}
