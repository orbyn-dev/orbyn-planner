import type { WorkItem } from "../../core/planner/engineeringWork";
import { unsupported, type Engineering } from "../../state/engineeringLink";

function Group({ attention = false, items }: { attention?: boolean; items: WorkItem[] }) {
  if (!items.length) return null;
  return <section className="ap-activity" data-attention={attention}>
    <h2>{attention ? "Needs you" : "In progress"}<span>{items.length}</span></h2>
    {items.map(item => <div key={item.key} className="ap-work">
      <span>{item.title}</span>
      <small className={item.state === "failed" ? "red-text" : undefined}>
        {item.kind === "pull" ? "PR " + item.number : "Thread"}
        {item.state === "failed" && " · Failed"}
      </small>
    </div>)}
  </section>;
}

export function ActivityList({ status, needsYou, running }: {
  status: Engineering["status"]; needsYou: WorkItem[]; running: WorkItem[];
}) {
  if (status === "unsupported") return <p>{unsupported}</p>;
  if (status === "unlinked") return <p>Engineering is not connected</p>;
  if (!needsYou.length && !running.length) return <p>Nothing is running.</p>;
  return <>
    <Group attention items={needsYou} />
    <Group items={running} />
  </>;
}
