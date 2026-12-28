import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { consumeShellRequest, peekShellRequest, subscribeShellRequests } from "../../state/shellRequests";
import { usePageView } from "../../state/pageViews";
import { hasMacShortcuts } from "../../state/shortcuts";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";
import { useNow } from "../../state/clock";
import { useContentFlags } from "../../lib/contentWidth";
import { useRouter } from "../../state/router";
import { Icon } from "../../ui/primitives/Icon";
import { usePageAction } from "../../ui/product/PageAction";
import { formatDue, isDueToday, isOverdue } from "../../core/planner/dates";
import { usePlannerSelector } from "../../state/store";
import { Swatch } from "../../ui/product/Swatch";
import { ProjectDialog } from "./ProjectDialog";
import { projectStats } from "./stats";

/** Projects as an aligned table (Planner native-feel nf-projects): the top row owns New project; the page keeps its heading, find pill and Active / Done filter. */
export function ProjectsPage() {
  const projects = usePlannerSelector((state) => state.projects);
  const tasks = usePlannerSelector((state) => state.tasks);
  const { navigate } = useRouter();
  const { table } = useContentFlags();
  const now = useNow();
  const [show, setShow] = useState<"active" | "done">("active");
  usePageView(`projects-${show}`);
  const [find, setFind] = useState("");
  const [creating, setCreating] = useState(false);
  const phone = useMediaQuery(PHONE_QUERY);
  const shell = useSyncExternalStore(subscribeShellRequests, peekShellRequest);
  const request = !phone && hasMacShortcuts() && (shell?.kind === "projects-show" || shell?.kind === "new-project") ? shell : null;
  const [handled, setHandled] = useState<typeof request>(null);
  if (request && request !== handled) {
    setHandled(request);
    if (request.kind === "projects-show") setShow(request.show);
    else setCreating(true);
  }
  useEffect(() => {
    if (request) consumeShellRequest(request);
  }, [request]);

  const openNew = useCallback(() => setCreating(true), []);
  usePageAction({ label: "New project", icon: "plus", onClick: openNew });

  const active = projects.filter((p) => !p.archived).length;
  const shown = useMemo(
    () => projects.filter((p) => p.archived === (show === "done") && p.name.toLowerCase().includes(find.trim().toLowerCase())),
    [projects, show, find],
  );

  return (
    <div className="pg">
      <div className="pg-head"><h1>Projects</h1><span className="page-sub">{active} active</span></div>

      <div className="pj-filters">
        <label className="pj-find">
          <Icon name="search" small />
          <input aria-label="Find a project" placeholder="Find a project" value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
        <div role="radiogroup" aria-label="Show" className="pills view-pills">
          {(["active", "done"] as const).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={show === v} className="pill vpill" onClick={() => setShow(v)}>
              {v === "active" ? "Active" : "Done"}
            </button>
          ))}
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="pg-empty">
          <h2>No projects</h2>
          <button type="button" className="btn sec" onClick={openNew}>
            <Icon name="plus" small />
            New project
          </button>
        </div>
      ) : shown.length === 0 ? (
        <p className="pg-note">{show === "done" ? "No finished projects." : "No projects match."}</p>
      ) : (
        <div className="pj-table">
          <div className="pj-head" aria-hidden="true"><span>Project</span><span>Next</span><span>Due</span><span>Done</span></div>
          <ul className="pj-rows">
            {shown.map((p) => {
              const stats = projectStats(tasks, p.id);
              const act = !p.archived && p.goal !== null && (isOverdue(p.goal, now) || isDueToday(p.goal, now));
              return (
                <li key={p.id} className="pj-row" data-row-id={p.id}>
                  <button type="button" className="pj-name" onClick={() => navigate(`/projects/${p.id}`)}>
                    <Swatch colour={p.colour} />
                    <span>{p.name}</span>
                  </button>
                  {table && <span className="lst">{stats.next ? `Next · ${stats.next.title}` : "Nothing open"}</span>}
                  <span className="pj-next">{stats.next?.title ?? <span className="t3">Nothing open</span>}</span>
                  <span className={act ? "pj-due amber" : p.goal ? "pj-due" : "pj-due none"}>{p.goal ? formatDue(p.goal, now) : "No date"}</span>
                  <div className="meter pj-meter" role="progressbar" aria-label={`${p.name}: ${stats.done} of ${stats.total} tasks`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={stats.percent}>
                    <i style={{ width: `${stats.percent}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {creating && <ProjectDialog onClose={() => setCreating(false)} onSaved={(p) => navigate(`/projects/${p.id}`)} />}
    </div>
  );
}
