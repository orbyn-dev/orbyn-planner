import type { EngineeringSnapshot, WorkItem } from "../../core/planner/engineeringWork";
import { unsupported, type Engineering } from "../../state/engineeringLink";
import { workLabel, workName } from "../progress";

type Projects = EngineeringSnapshot["projects"];

function Group({ attention = false, items, projects }: { attention?: boolean; items: WorkItem[]; projects: Projects }) {
  if (!items.length) return null;
  return <section className="ap-activity" data-attention={attention}>
    <h2>{attention ? "Needs you" : "In progress"}<span>{items.length}</span></h2>
    {items.map(item => <div key={item.key} className="ap-work">
      <span>{item.title}</span>
      {attention
        ? <small className={item.state === "failed" ? "red-text" : "ap-warning"}>{workLabel(item)}</small>
        : <small>{projects.find(p => p.id === item.projectId)?.name} · {workName(item)}</small>}
    </div>)}
  </section>;
}

export function ActivityList({ status, needsYou, running, projects }: {
  status: Engineering["status"]; needsYou: WorkItem[]; running: WorkItem[]; projects: Projects;
}) {
  if (status === "unsupported") return <p>{unsupported}</p>;
  if (status === "unlinked") return <p>Engineering is not connected</p>;
  if (!needsYou.length && !running.length) return <p>Nothing is running.</p>;
  return <>
    <Group attention items={needsYou} projects={projects} />
    <Group items={running} projects={projects} />
  </>;
}
