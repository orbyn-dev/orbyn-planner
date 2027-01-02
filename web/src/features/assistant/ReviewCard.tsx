import { useState } from "react";
import { addDays, dateKey, formatTime, shortDay, dateOf } from "../../core/planner/dates";
import type { DayLedger, LedgerRow } from "../../core/planner/dayLedger";
import type { ChatAnswer } from "../../state/assistantChats";
import { useMinute } from "../../state/clock";
import { useStore } from "../../state/store";
import { useUi } from "../../ui/product/UiProvider";
import { LedgerList, WeekTable } from "../progress";

interface Props {
  summary?: string;
  review: Extract<ChatAnswer, { kind: "review" }>;
  ledger: DayLedger;
  at: string;
  live: (row: LedgerRow) => LedgerRow;
}

export function ReviewCard({ summary, review, ledger, at, live }: Props) {
  const store = useStore();
  const ui = useUi();
  const now = useMinute();
  const [picking, setPicking] = useState<{ id: string; day: string }>();
  const snapshot = review.ledger ?? ledger;
  const today = review.day === ledger.day;
  const rows = snapshot.rows.map(live);
  function actions(row: LedgerRow) {
    if (!today || row.state !== "open") return null;
    const task = store.getState().tasks.find(t => t.id === row.taskId && !t.deletedAt);
    if (!task || task.repeat) return null; // The row itself opens the task panel for a repeat.
    const move = (day: string) => {
      store.updateTask(task.id, { due: day + (task.due?.slice(10) ?? "") });
      setPicking(undefined);
      ui.showToast(`Moved to ${shortDay(dateOf(day))}`, () => store.updateTask(task.id, { due: task.due }));
    };
    return (
      <div className="ap-actions">
        <button className="ghost" onClick={() => move(dateKey(addDays(now, 1)))}>Tomorrow</button>
        {picking?.id === task.id
          ? <>
              <input autoFocus type="date" aria-label="Pick a date" value={picking.day}
                onChange={e => setPicking({ id: task.id, day: e.target.value })}
                onKeyDown={e => {
                  if (e.key === "Enter" && picking.day) move(picking.day);
                  if (e.key === "Escape") setPicking(undefined);
                }} />
              {/* A typed date is valid before its year is complete, so moving waits for this. */}
              <button className="ghost" disabled={!picking.day} onClick={() => move(picking.day)}>Move</button>
            </>
          : <button className="ghost" onClick={() => setPicking({ id: task.id, day: "" })}>Pick a date</button>}
        <button className="ghost" onClick={() => {
          store.deleteTask(task.id);
          ui.showToast("Dropped", () => store.restoreTask(task.id));
        }}>Drop</button>
      </div>
    );
  }
  return (
    <section className="ap-review">
      {summary ? <p>{summary}</p> : <p>{today ? "Today so far" : shortDay(dateOf(review.day))}, at {formatTime(new Date(at))}: {snapshot.done} of {snapshot.planned} planned tasks done, {snapshot.left} left.
        {" "}{snapshot.unplannedDone.length} more finished that were not planned.</p>}
      <LedgerList title="Left" rows={rows.filter(r => r.state !== "done")} actions={actions} />
      <LedgerList title="Done" rows={rows.filter(r => r.state === "done")} />
      <LedgerList title="Finished, not planned" rows={snapshot.unplannedDone.map(live)} />
      {review.week && <><h2 className="ledger-heading">Last 7 days</h2><WeekTable days={review.week} /></>}
    </section>
  );
}
