import { Fragment, useEffect, useMemo, useReducer, useState, useSyncExternalStore } from "react";
import { VirtualList } from "../../ui/primitives/VirtualList";
import { consumeShellRequest, peekShellRequest, subscribeShellRequests } from "../../state/shellRequests";
import { usePageView } from "../../state/pageViews";
import { hasMacShortcuts } from "../../state/shortcuts";
import { useNow } from "../../state/clock";
import { useUi } from "../../ui/product/UiProvider";
import { EmptyState, PageHeader } from "../../ui/primitives/EmptyState";
import { Icon } from "../../ui/primitives/Icon";
import { formatDue } from "../../core/planner/dates";
import { usePlannerSelector } from "../../state/store";
import { QuickAddField } from "./QuickAddField";
import { DUE_FILTERS, completedGroups, dueText, isOpen, needsAction, type DueFilter } from "./selectors";
import { NO_FILTERS, applyFilters, filterCount, type TaskFilters } from "./taskFilters";
import { FiltersSheet, ActiveFilters, matchesQuery } from "./FiltersSheet";
import { useContentFlags } from "../../lib/contentWidth";
import { FilterChip } from "./FilterChip";
import { canCompleteTask } from "../../core/planner/coverage";
import { LANES, LANE_LABELS, laneOf, type Lane } from "../../core/planner/taskStatus";
import { focusCard } from "../../lib/focus";
import { useMoveTask } from "./useMoveTask";
import { CardMenu, cardLabel, laneForKey } from "./CardMenu";
import { ViewOptionsButton } from "./ViewOptionsButton";
import { groupFor, lanesFor, loadViewOptions, saveViewOptions, type ViewOptions } from "./viewOptions";
import { tagLabels } from "./TagChips";
import { Check, TaskRow, useTaskActions } from "./TaskRow";
import { Swatch } from "../../ui/product/Swatch";
import type { Priority, Task } from "../../core/planner/types";
import { statusOf } from "../../core/planner/taskStatus";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";

type View = "list" | "board";

/** A card of the Tasks board: draggable to another lane; the "…" menu and Alt+Left / Alt+Right move it for the keyboard (Planner Designs v52). */
function BoardCard({ task, index, of, onDragging }: { task: Task; index: number; of: number; onDragging: (id: string | null) => void }) {
  const lists = usePlannerSelector((state) => state.lists);
  const canMarkDone = usePlannerSelector((state) => canCompleteTask(state, task));
  const { open } = useTaskActions(task);
  const move = useMoveTask();
  const now = useNow();
  const list = lists.find((l) => l.id === task.listId);
  const here = laneOf(task);
  const cardLanes = LANES.map((l) => ({ key: l, label: LANE_LABELS[l] }));
  const stepsDone = task.checklist.filter((c) => c.done).length;
  const steps = { done: stepsDone, percent: task.checklist.length === 0 ? 0 : Math.round((stepsDone / task.checklist.length) * 100) };
  return (
    <li
      className={task.done ? "tcard done" : "tcard"}
      data-row-id={task.id}
      data-done={task.done}
      tabIndex={0}
      aria-label={cardLabel(task.title, LANE_LABELS[here], index, of)}
      onKeyDown={(e) => {
        const to = laneForKey(e, cardLanes, here);
        if (to === null || (to === "done" && !canMarkDone)) return;
        e.preventDefault();
        move(task, to as Lane);
        focusCard(task.id);
      }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", task.id);
        e.dataTransfer.effectAllowed = "move";
        onDragging(task.id);
      }}
      onDragEnd={() => onDragging(null)}
    >
      <button type="button" className="tt tc-title link-btn" onClick={open}>{task.title}</button>
      <span className="m tc-meta">
        {list && <Swatch colour={list.colour} />}
        <span>
          {list?.name}{list?.name && task.due && " · "}
          {task.due && <span style={needsAction(task, now) ? { color: "var(--amber-text)" } : undefined}>{formatDue(task.due, now)}</span>}
        </span>
      </span>
      {task.checklist.length > 0 && (
        // The card’s bar: the steps done out of all steps (work-board, under "Launch brief").
        <div className="meter tc-meter" role="progressbar" aria-label={`${task.title}: ${steps.done} of ${task.checklist.length} steps`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={steps.percent}>
          <i style={{ width: `${steps.percent}%` }} />
        </div>
      )}
      <CardMenu title={task.title} lanes={cardLanes} current={here} done={task.done} canMarkDone={canMarkDone} onOpen={open} onMarkDone={() => { move(task, "done"); focusCard(task.id); }} onMove={(l) => { move(task, l as Lane); focusCard(task.id); }} />
    </li>
  );
}

export function TasksPage() {
  const tasks = usePlannerSelector((state) => state.tasks);
  const lists = usePlannerSelector((state) => state.lists);
  const tags = usePlannerSelector((state) => state.tags);
  const ui = useUi();
  const now = useNow();
  const phone = useMediaQuery(PHONE_QUERY);
  const [view, setView] = useState<View>("list");
  usePageView(`tasks-${view}`);
  // One clock tick for the whole board as dates enter the last hour.
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (view !== "board") return;
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [view]);
  const shell = useSyncExternalStore(subscribeShellRequests, peekShellRequest);
  const request = !phone && hasMacShortcuts() && shell?.kind === "tasks-view" ? shell : null;
  const [handled, setHandled] = useState<typeof request>(null);
  if (request && request !== handled) {
    setHandled(request);
    setView(request.view);
  }
  useEffect(() => {
    if (request) consumeShellRequest(request);
  }, [request]);

  const [options, setOptions] = useState<ViewOptions>(loadViewOptions);
  const change = (next: ViewOptions) => {
    setOptions(next);
    saveViewOptions(next);
  };
  const [filters, setFilters] = useState<TaskFilters>(NO_FILTERS);
  // The chips of a wide page take one choice each; the Filters sheet of a narrow one takes several (Planner Designs v70).
  const firstDue = filters.dues[0];
  const due: DueFilter = firstDue === undefined || firstDue === "none" ? "any" : firstDue;
  const priority: Priority | "any" = filters.priorities[0] ?? "any";
  const listId = filters.lists[0] ?? "";
  const tagId = filters.tags[0] ?? "";
  const setDue = (v: DueFilter) => setFilters((f) => ({ ...f, dues: v === "any" ? [] : [v] }));
  const setPriority = (v: Priority | "any") => setFilters((f) => ({ ...f, priorities: v === "any" ? [] : [v] }));
  const setListId = (v: string) => setFilters((f) => ({ ...f, lists: v === "" ? [] : [v] }));
  const setTagId = (v: string) => setFilters((f) => ({ ...f, tags: v === "" ? [] : [v] }));
  const { table: narrowTable } = useContentFlags();
  // With the task panel open on a desktop, the page keeps its 480 px column: the compact table (list above due) and the Filters chip, as drawn in nf-task-panel.
  const compact = ui.taskId !== null && !phone;
  const table = narrowTable || compact;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  // Phone Tasks searches inline too: the icon-only Search tasks button opens the same field, filtered by typed.
  const typed = (table || phone) && searching ? query.trim() : "";
  const count = filterCount(filters);
  const liveTags = tags.filter((t) => t.deletedAt === null);
  const labels = tagLabels(tags);
  const openCount = tasks.filter(isOpen).length;
  const anyTask = tasks.some((t) => t.deletedAt === null);
  const ready = usePlannerSelector((state) => state.ready || !options.showCompleted && state.coverage?.phase === "partial" && state.coverage.openTasks === true);

  // Off (the default): open tasks, and tasks finished today staying where they were. On: every completed task too.
  const shown = useMemo(() => {
    const base = applyFilters(tasks, filters, now, options.showCompleted);
    return typed === "" ? base : base.filter((t) => matchesQuery(t, typed, lists, tags));
  }, [tasks, now, filters, options.showCompleted, typed, lists, tags]);
  // On, the list keeps the finished ones apart, under Completed, by the day they were finished.
  const groups = useMemo(() => groupFor(options.showCompleted ? shown.filter((t) => !t.done) : shown, lists, now, options), [shown, lists, now, options]);
  const completed = useMemo(() => (options.showCompleted ? completedGroups(shown, now) : []), [shown, now, options.showCompleted]);
  const lanes = useMemo(() => lanesFor(shown, options), [shown, options]);
  const move = useMoveTask();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Lane | null>(null);

  if (!ready) {
    return compact ? (
      <div className="tasks-compact">
        <div className="compact-head"><h1>Tasks</h1></div>
        <div className="compact-loading" role="status">Loading tasks</div>
      </div>
    ) : (
      <>
        <div className="tasks-content"><PageHeader className="tasks-head" title="Tasks" /><div className="empty" role="status">Loading tasks</div></div>
      </>
    );
  }

  const sub = view === "board" ? "Board" : count > 0 ? `${shown.length} of ${openCount} open` : `${openCount} open`;
  const searchingMode = (table || phone) && searching;
  const head = searchingMode ? (
    <>
      <div className="srow-bar">
        <button type="button" className="ghost icon" aria-label="Back" onClick={() => { setSearching(false); setQuery(""); }}>
          <Icon name="left" small />
        </button>
        <label className="field srch">
          <Icon name="search" small />
          <input aria-label="Search tasks" placeholder="Search tasks" value={query} autoFocus onChange={(e) => setQuery(e.target.value)} />
          {query !== "" && (
            <button type="button" className="chip-x" aria-label="Clear" onClick={() => setQuery("")}>
              <Icon name="x" small />
            </button>
          )}
        </label>
        <button type="button" className="ghost" onClick={() => { setSearching(false); setQuery(""); }}>Cancel</button>
      </div>
      {typed !== "" && shown.length > 0 && <div className="nwhint" role="status">{shown.length} {shown.length === 1 ? "task matches" : "tasks match"} “{typed}”</div>}
    </>
  ) : compact ? (
    <div className="compact-head">
      <h1>Tasks</h1>
      {sub && <span className="sub">{sub}</span>}
      <span className="grow" />
      <ViewOptionsButton view={view} options={options} onChange={change} />
    </div>
  ) : (
    <PageHeader className="tasks-head" title="Tasks" sub={sub}>
      <ViewOptionsButton view={view} options={options} onChange={change} />
    </PageHeader>
  );

  // The phone's grouped rows, shared by the list and its inline search.
  const phoneRows = (
    <>
      {shown.length === 0 ? (
        typed !== "" ? (
          <div className="nores">
            <b>No tasks match “{typed}”</b>
            <span>Try a task name, a list or a tag.</span>
            <button type="button" className="ghost" onClick={() => setQuery("")}>Clear search</button>
          </div>
        ) : (
          <EmptyState className="tasks-empty" title={anyTask ? "No tasks match" : "No tasks yet"} body={anyTask ? "Try another filter." : "Add one below, or use Add a task."} />
        )
      ) : (
        groups.map((g) => (
          <Fragment key={g.key}>
            <div className={g.amber ? "pn-group warn" : "pn-group"}><b>{g.label}</b><span>{g.tasks.filter((t) => !t.done).length}</span></div>
            <ul className="pn-tasks">
              {g.tasks.map((t) => (
                <li key={t.id} className={t.done ? "pn-task done" : "pn-task"} data-row-id={t.id}>
                  <Check task={t} />
                  <button type="button" className="what link-btn" onClick={() => ui.openTask(t.id)}>
                    {t.title}
                    {!t.done && statusOf(t) === "blocked" && <span className="st"> · Blocked</span>}
                  </button>
                  <span className={needsAction(t, now) ? "when amber" : "when"}>{dueText(t, now)}</span>
                </li>
              ))}
            </ul>
          </Fragment>
        ))
      )}
      <QuickAddField className="quick-add p-quick" withIcon />
    </>
  );

  // Phone Tasks (nf-phone-tasks): no top row or page action; List / Board, Filters and search on one row; 44 px rows grouped by when.
  // The search icon opens the inline search above the same grouped rows (typed filters shown); Back or Cancel returns to the list.
  if (phone && view === "list" && searchingMode) {
    return (
      <div className="p-body tasks-phone">
        {head}
        {phoneRows}
      </div>
    );
  }
  if (phone && view === "list") {
    return (
      <div className="p-body tasks-phone">
        <div className="pn-ph"><h1>Tasks</h1><span className="sub">{openCount} open</span></div>
        <div className="pn-filters">
          <div role="radiogroup" aria-label="View" className="pills view-pills">
            {(["list", "board"] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} className="pill vpill" onClick={() => setView(v)}>
                {v === "list" ? "List" : "Board"}
              </button>
            ))}
          </div>
          <span className="gl" />
          <button type="button" className={count > 0 ? "pill filter-chip on" : "pill filter-chip"} aria-haspopup="dialog" onClick={() => setSheetOpen(true)}>
            {count > 0 ? `Filters · ${count}` : "Filters"}
          </button>
          <button type="button" className="pill search-tasks icon-only" aria-label="Search tasks" onClick={() => setSearching(true)}>
            <Icon name="search" small />
          </button>
        </div>
        {sheetOpen && <FiltersSheet filters={filters} onChange={setFilters} lists={lists} tags={tags} onClose={() => setSheetOpen(false)} />}
        {phoneRows}
      </div>
    );
  }

  const toolbar = searchingMode ? null : (
    <div className="filters toolbar">
      <div role="radiogroup" aria-label="View" className="pills view-pills">
        {(["list", "board"] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={view === v} className="pill vpill" onClick={() => setView(v)}>
            {v === "list" ? "List" : "Board"}
          </button>
        ))}
      </div>
      {table ? (
        <>
          <span className="grow" />
          <button type="button" className={count > 0 ? "pill filter-chip on" : "pill filter-chip"} aria-haspopup="dialog" onClick={() => setSheetOpen(true)}>
            {count > 0 ? `Filters · ${count}` : "Filters"}
          </button>
          <button type="button" className="pill search-tasks icon-only" aria-label="Search tasks" onClick={() => setSearching(true)}>
            <Icon name="search" small />
          </button>
        </>
      ) : (
        <>
          <FilterChip label="Due date" value={due} options={DUE_FILTERS.map((f) => ({ value: f.id, label: f.label }))} onChange={setDue} />
          <FilterChip
            label="Priority"
            value={priority}
            options={[
              { value: "any", label: "Any priority" },
              { value: "high", label: "High" },
              { value: "medium", label: "Medium" },
              { value: "low", label: "Low" },
              { value: "none", label: "None" },
            ]}
            onChange={setPriority}
          />
          <FilterChip label="List" value={listId} options={[{ value: "", label: "Any list" }, ...lists.map((l) => ({ value: l.id, label: l.name }))]} onChange={setListId} />
          {liveTags.length > 0 && (
            <FilterChip
              label="Tag"
              value={liveTags.some((t) => t.id === tagId) ? tagId : ""}
              options={[{ value: "", label: "Any tag" }, ...liveTags.map((t) => ({ value: t.id, label: labels.get(t.id) ?? t.name }))]}
              onChange={setTagId}
            />
          )}
          <span className="grow" />
          <button type="button" className="pill search-tasks" onClick={ui.openSearch}>
            <Icon name="search" small />
            Search tasks
          </button>
        </>
      )}
    </div>
  );

  const content = (
    <>
      {head}
      {toolbar}
      {!searchingMode && table && <ActiveFilters filters={filters} onChange={setFilters} lists={lists} tags={tags} />}
      {sheetOpen && <FiltersSheet filters={filters} onChange={setFilters} lists={lists} tags={tags} onClose={() => setSheetOpen(false)} />}

      {shown.length === 0 ? (
        typed !== "" ? (
          <div className="nores">
            <b>No tasks match “{typed}”</b>
            <span>Try a task name, a list or a tag.</span>
            <button type="button" className="ghost" onClick={() => setQuery("")}>Clear search</button>
          </div>
        ) : (
          <EmptyState
            className="tasks-empty"
            title={anyTask ? "No tasks match" : "No tasks yet"}
            body={anyTask ? "Try another filter." : "Add one below, or use Add a task."}
          />
        )
      ) : view === "list" ? (
        <div className={compact ? "tbl-wrap compact-wrap" : "tbl-wrap"}>
          <ul className="tbl">
            <li className={compact ? "tr h tasks compact" : "tr h tasks"} aria-hidden="true" style={{ gridTemplateColumns: compact ? "var(--sp-22) minmax(0,1fr) var(--sp-84)" : "var(--sp-22) minmax(0,1fr) var(--sp-120) var(--sp-110) var(--sp-70)" }}>
              {compact ? <><span /><span>Task</span><span>Due</span></> : <><span /><span>Task</span><span>List</span><span>Due</span><span>Priority</span></>}
            </li>
          </ul>
          {groups.map((g) => (
            <section key={g.key} className="t-group" aria-label={g.label}>
              {g.label && (
                <div className={g.amber ? "bh g-head warn" : "bh g-head"}>
                  <b className={g.amber ? "amber" : undefined}>{g.label}</b>
                  <span className="meta">{g.tasks.filter((t) => !t.done).length}</span>
                </div>
              )}
              <VirtualList className="tbl g-rows" totalCount={shown.length} items={g.tasks} getKey={(t) => t.id}>
                {(t) => <TaskRow task={t} query={typed} layout={compact ? "compact" : "tasks"} active={ui.taskId === t.id} />}
              </VirtualList>
            </section>
          ))}
          {completed.length > 0 && (
            <section className="t-group" aria-label="Completed">
              <div className="bh g-head">
                <b>Completed</b>
                <span className="meta">{completed.reduce((n, g) => n + g.tasks.length, 0)}</span>
              </div>
              {completed.map((g) => (
                <div key={g.key} role="group" aria-label={g.label}>
                  <div className="bh sub">
                    <span>{g.label}</span>
                  </div>
                  <VirtualList className="tbl g-rows" totalCount={shown.length} items={g.tasks} getKey={(t) => t.id}>
                    {(t) => <TaskRow task={t} query={typed} layout={compact ? "compact" : "tasks"} active={ui.taskId === t.id} />}
                  </VirtualList>
                </div>
              ))}
            </section>
          )}
        </div>
      ) : (
        <div className="board" style={{ gridTemplateColumns: `repeat(${lanes.length}, minmax(0, 1fr))` }}>
          {lanes.map(({ lane, label, tasks: cards }) => (
            <section
              key={lane}
              className={over === lane ? "lane drop" : "lane"}
              aria-label={label}
              onDragOver={(e) => {
                if (dragging === null) return;
                e.preventDefault();
                setOver(lane);
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && over === lane && setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                const task = tasks.find((t) => t.id === (e.dataTransfer.getData("text/plain") || dragging));
                setOver(null);
                setDragging(null);
                if (task) move(task, lane);
              }}
            >
              <h2 className="lane-h"><span>{label}</span><span>{cards.length}</span></h2>
              <VirtualList totalCount={shown.length} className="cards" items={cards} getKey={(t) => t.id} pinnedKeys={dragging ? [dragging] : []}>
                {(t, i) => <BoardCard task={t} index={i} of={cards.length} onDragging={setDragging} />}
              </VirtualList>
              {over === lane && dragging !== null && <p className="t3 drop-hint">Drop to move to {label}</p>}
            </section>
          ))}
        </div>
      )}
      {view === "board" && !searchingMode && (
        <p className="board-hint">
          <kbd>Tab</kbd> reaches a card · <kbd>Enter</kbd> or <kbd>Space</kbd> on … opens the menu · <kbd>Alt+←</kbd> <kbd>Alt+→</kbd> move the card one lane.
        </p>
      )}

      {compact ? <QuickAddField className="quick-add" withIcon /> : <QuickAddField className={view === "board" ? "quick-add board-add" : "quick-add tasks-add"} withIcon />}
    </>
  );

  return compact ? <div className="tasks-compact">{content}</div> : <div className="tasks-content">{content}</div>;
}
