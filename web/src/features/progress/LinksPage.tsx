import { useState } from "react";
import { formatTime } from "../../core/planner/dates";
import type { WorkItem } from "../../core/planner/engineeringWork";
import { openExternal } from "../../lib/links";
import { unsupported, type Engineering } from "../../state/engineeringLink";
import { useRouter } from "../../state/router";
import { setSettingsTarget } from "../../state/settingsTarget";
import { usePlannerSelector, useStore } from "../../state/store";

const normalize = (name: string) => name.toLowerCase().replace(/[- ]/g, "");
export const lastKnown = (app: Engineering) => app.status === "offline" && app.snapshot
  ? formatTime(new Date(app.snapshot.generatedAt)) : null;

export function EngineeringNotice({ app }: { app: Engineering }) {
  const time = lastKnown(app);
  if (!app.snapshot) return null;
  return <>
    {time && <div className="ledger-row engineering-row" role="status">
      <span>{app.error} Last known {time}.</span>
      <button className="ghost" disabled={app.busy} onClick={app.refresh}>Try again</button>
    </div>}
    {app.snapshot.truncated && <small>Showing the latest 200 items from Engineering.</small>}
  </>;
}

export function LinksPage({ app }: { app: Engineering }) {
  const { navigate } = useRouter();
  const projects = usePlannerSelector(s => s.projects);
  const [choices, setChoices] = useState<Record<string, string>>({});
  if (app.status === "unsupported") return <div className="pg-empty">{unsupported}</div>;
  if (!app.snapshot) return <div className="pg-empty">
    <h2>Engineering is not connected</h2>
    <button className="btn" onClick={() => { setSettingsTarget("Connected apps"); navigate("/settings"); }}>Connect Engineering</button>
  </div>;
  const rows = app.snapshot.projects;
  return <>
    <p>A merged pull request ticks its planned task. Other work shows as not planned.</p>
    {[true, false].map(linked => {
      const group = rows.filter(p => !!app.links.projects[p.id] === linked);
      return <section key={String(linked)}>
        <h2 className="ledger-heading">{linked ? "Linked" : "Not linked"} <small>{group.length}</small></h2>
        {group.map(({ id, name }) => {
          const selected = choices[id] ?? projects.find(p => normalize(p.name) === normalize(name))?.id;
          return <div className="ledger-row engineering-row" key={id}>
            <span>{name}</span>
            {linked ? <>
              <span>{projects.find(p => p.id === app.links.projects[id])?.name}</span>
              <button className="ghost" onClick={() => app.project(id, null)}>Unlink</button>
            </> : <>
              <select aria-label={name} value={selected ?? ""} onChange={e => setChoices({ ...choices, [id]: e.target.value })}>
                <option value="">—</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button className="ghost" disabled={!selected} onClick={() => selected && app.project(id, selected)}>Link to project</button>
            </>}
          </div>;
        })}
      </section>;
    })}
  </>;
}

const labels = { running: "In progress", open: "Open", needs_you: "Waiting for your review",
  merged: "merged", closed: "Closed", failed: "Failed" };

export const workName = (item: WorkItem) => item.kind === "pull" ? "PR " + item.number : "Thread";

export function workLabel(item: WorkItem) {
  const name = workName(item);
  if (item.state === "merged") return name + " merged" + (item.mergedAt ? " " + formatTime(new Date(item.mergedAt)) : "");
  return name + " · " + labels[item.state];
}

export function WorkRows({ app, rows, day, compact }: { app: Engineering; rows: WorkItem[]; day: string; compact?: boolean }) {
  const store = useStore();
  const tasks = usePlannerSelector(s => s.tasks);
  const projects = usePlannerSelector(s => s.projects);
  const [choosing, setChoosing] = useState<string>();
  return rows.map(item => {
    const projectId = app.links.projects[item.projectId];
    const options = tasks.filter(t => !t.deletedAt && !t.repeat && !t.done)
      .sort((a, b) => Number(b.projectId === projectId) - Number(a.projectId === projectId));
    const title = <><span>{item.title}</span><small className="ledger-meta">
      {!compact && <span>{projects.find(p => p.id === projectId)?.name}</span>}<span>{workLabel(item)}</span>
    </small></>;
    return <li key={item.key} className="ledger-row engineering-row">
      {item.url ? <button className="ledger-label" onClick={() => openExternal(item.url!)}>{title}</button>
        : <div className="ledger-label">{title}</div>}
      {!compact && <>
        {choosing === item.key ? <select aria-label="Link to task" value="" onChange={e => {
          if (e.target.value) app.link(item.key, e.target.value);
          setChoosing(undefined);
        }}>
          <option value="">Link to task</option>
          {options.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
        </select> : <button className="ghost" disabled={!options.length} onClick={() => setChoosing(item.key)}>Link to task</button>}
        {item.state !== "merged" && item.state !== "closed" && <button className="ghost" onClick={() => {
          const task = store.addTask({ title: item.title, due: day, projectId });
          app.link(item.key, task.id);
        }}>Add to plan</button>}
      </>}
    </li>;
  });
}
