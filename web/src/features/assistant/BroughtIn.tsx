import { formatTime, MONTHS, shortDay } from "../../core/planner/dates";
import type { Conversation } from "../../state/conversations";
import { Icon } from "../../ui/primitives/Icon";

export function when(c: Conversation, today: string) {
  const date = new Date(c.start);
  const day = c.day === today ? "Today" : shortDay(date) + " " + MONTHS[date.getMonth()]!.slice(0, 3);
  return day + " " + formatTime(date);
}

export function reference(c: Conversation, today: string) {
  return when(c, today) + ": " + c.messages[0]!.ask;
}

export function BroughtIn({ held, today, remove }: {
  held: Conversation[]; today: string; remove: (id: string) => void;
}) {
  return held.map(c => <div key={c.id} className="ap-line ap-held">
    <span>{reference(c, today)}</span>
    <button className="ghost" aria-label="Take out" onClick={() => remove(c.id)}><Icon name="x" /></button>
  </div>);
}
