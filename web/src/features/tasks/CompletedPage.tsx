import { useState } from "react";
import { useNow } from "../../state/clock";
import { VirtualList } from "../../ui/primitives/VirtualList";
import { formatDue, makeDue } from "../../core/planner/dates";
import { usePlannerSelector, useStore } from "../../state/store";
import { RESTORE_DAYS } from "../../core/planner/types";
import { TaskRow } from "./TaskRow";
import { Swatch } from "../../ui/product/Swatch";

type Tab = "completed" | "deleted";

/** Completed and deleted: tasks only, newest first on both tabs; the footer counts the deleted tasks and sits on both (nf-completed). */
export function CompletedPage() {
  const store = useStore();
  const tasks = usePlannerSelector((state) => state.tasks);
  const lists = usePlannerSelector((state) => state.lists);
  const now = useNow();
  const [tab, setTab] = useState<Tab>("completed");

  const day = (iso: string | null) => (iso ? formatDue(makeDue(new Date(iso), false), now) : "");
  const completed = tasks
    .filter((t) => t.done && t.deletedAt === null)
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  const deleted = tasks
    .filter((t) => t.deletedAt !== null)
    .sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? ""));

  return (
    <div className="pg">
      <div className="pg-head"><h1>Completed and deleted</h1></div>
      <div role="tablist" aria-label="Completed and deleted" className="pg-tabs">
        {(["completed", "deleted"] as const).map((id) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="tab-panel" className={tab === id ? "pg-tab on" : "pg-tab"} onClick={() => setTab(id)}>
            {id === "completed" ? "Completed" : "Deleted"}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`} className="cp-wrap">
        {tab === "completed" ? (
          completed.length === 0 ? (
            <p className="cp-empty">Nothing completed</p>
          ) : (
            <VirtualList className="tbl" items={completed} getKey={(t) => t.id}>
              {(t) => <TaskRow task={t} layout="completed" extra={day(t.completedAt)} />}
            </VirtualList>
          )
        ) : deleted.length === 0 ? (
          <p className="cp-empty">Nothing deleted. Deleted tasks stay here for {RESTORE_DAYS} days.</p>
        ) : (
          <VirtualList className="tbl" items={deleted} getKey={(t) => t.id}>
            {(t) => {
              const list = lists.find((l) => l.id === t.listId);
              return (
                <li key={t.id} className="cp-row deleted">
                  <span className="cp-title">{t.title}</span>
                  <span className="cp-list">
                    {list && (<><Swatch colour={list.colour} />{list.name}</>)}
                  </span>
                  <span className="cp-when">{day(t.deletedAt)}</span>
                  <button type="button" className="btn ghost sm" aria-label={`Put back ${t.title}`} onClick={() => store.restoreTask(t.id)}>
                    Put back
                  </button>
                </li>
              );
            }}
          </VirtualList>
        )}
      </div>
      <p className="pg-note">
        Deleted items: {deleted.length} · kept for {RESTORE_DAYS} days, then removed for good.
      </p>
    </div>
  );
}
