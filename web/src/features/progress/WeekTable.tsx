import type { ReactNode } from "react";
import { dateOf, shortDay } from "../../core/planner/dates";
import type { WeekDay } from "../../core/planner/dayLedger";

export function WeekTable({ days }: { days: readonly WeekDay[] }): ReactNode {
  return (
    <table className="ledger-week">
      <thead>
        <tr><th>Day</th><th>Planned</th><th>Done</th><th>Left</th></tr>
      </thead>
      <tbody>
        {days.map(({ day, planned, done }, index) => (
          <tr key={day}>
            <th scope="row">{index === 0 ? "Today so far" : shortDay(dateOf(day))}</th>
            {planned === null || done === null ? <td colSpan={3}>No record</td>
              : planned === 0 ? <td colSpan={3}>Nothing planned</td>
              : <><td>{planned}</td><td>{done}</td><td>{planned - done}</td></>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
