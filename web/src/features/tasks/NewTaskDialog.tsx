import { useRef, useState } from "react";
import { useNow } from "../../state/clock";
import { usePrefs } from "../../state/prefs";
import { useUi } from "../../ui/product/UiProvider";
import { Portal } from "../../ui/primitives/Portal";
import { WhenField } from "../../ui/primitives/WhenField";
import { parseWhen, type When } from "../../core/planner/whenParser";
import { useDialog } from "../../ui/primitives/useDialog";
import { dateKey, makeDue, parseDue } from "../../core/planner/dates";
import { usePlannerSelector, useStore } from "../../state/store";
import { inOrder } from "../../core/planner/order";
import type { Repeat } from "../../core/planner/repeat";
import { PRIORITIES, type Priority } from "../../core/planner/types";
import { RepeatPicker } from "./RepeatPicker";
import { TASK_REMINDERS } from "./reminder";
import { Icon } from "../../ui/primitives/Icon";

/** The "New task" card: a title, and the details a person can fill in right away. */
export function NewTaskDialog() {
  const store = useStore();
  const ready = usePlannerSelector((state) => state.ready);
  const lists = usePlannerSelector((state) => state.lists);
  const projects = usePlannerSelector((state) => state.projects);
  const ui = useUi();
  const now = useNow();
  const { prefs } = usePrefs();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, ui.closeNewTask);

  const inbox = lists.find((l) => l.isInbox);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<When | null>(() => ui.newTaskDefaults.due ? parseWhen(ui.newTaskDefaults.due, now, "task", prefs.weekStart) : null);
  const day = due?.startDay ?? "";
  const time = due?.startTime ?? "";
  const [chosenList, setListId] = useState(ui.newTaskDefaults.listId ?? inbox?.id);
  const listId = lists.find((list) => list.id === chosenList)?.id ?? inbox?.id ?? "";
  const [priority, setPriority] = useState<Priority>("none");
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const [reminder, setReminder] = useState<number | null>(null);
  const [projectId, setProjectId] = useState(ui.newTaskDefaults.projectId ?? "");
  const [sectionId, setSectionId] = useState(ui.newTaskDefaults.sectionId ?? "");
  const project = projects.find((p) => p.id === projectId);

  const submit = () => {
    const text = title.trim();
    if (!text || !ready) return;
    let due: string | null = null;
    if (day || time) {
      const base = day ? parseDue(day).date : new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const [h = 0, m = 0] = time ? time.split(":").map(Number) : [];
      base.setHours(h, m);
      due = makeDue(base, time !== "");
    }
    // A repeat needs a date to start from: today when none was given.
    if (repeat && due === null) due = dateKey(now);
    const added = store.commands.ui.create({
      title: text,
      due,
      listId: listId || undefined,
      priority,
      repeat,
      reminder,
      projectId: projectId || null,
      sectionId: project && sectionId ? sectionId : null,
    });
    ui.closeNewTask();
    void added.then(task => { if (task) ui.showToast(`Added “${task.title}”`); });
  };

  return (
    <Portal>
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && ui.closeNewTask()}>
      <div ref={ref} className="authcard nt-dialog" role="dialog" aria-modal="true" aria-label="New task" tabIndex={-1}>
        <b className="card-title">New task</b>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor="nt-title">Title</label>
          <input id="nt-title" className="field" data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} />
          <WhenField label="Due" kind="task" value={due} now={now} weekStart={prefs.weekStart} onChange={setDue} />
          <label htmlFor="nt-list">List</label>
          <div className="nt-select">
          <select id="nt-list" className="field" value={listId} onChange={(e) => setListId(e.target.value)}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          <Icon name="down" small />
          </div>
          <div className="nt-rows">
          <div className="kv">
            <label htmlFor="nt-repeat-slot">Repeat</label>
            <b className="ctl" id="nt-repeat-slot">
              <RepeatPicker value={repeat} start={day || dateKey(now)} onChange={setRepeat} />
              <Icon name="down" small />
            </b>
          </div>
          <div className="kv">
            <label htmlFor="nt-reminder">Reminder</label>
            <b className="ctl">
              <select id="nt-reminder" className="inp" value={reminder ?? ""} onChange={(e) => setReminder(e.target.value === "" ? null : Number(e.target.value))}>
                {TASK_REMINDERS.map((r) => (
                  <option key={r.label} value={r.value ?? ""}>{r.label}</option>
                ))}
              </select>
              <Icon name="down" small />
            </b>
          </div>
          <div className="kv">
            <label htmlFor="nt-priority">Priority</label>
            <b className="ctl">
              <select id="nt-priority" className="inp" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{p === "none" ? "None" : p[0]!.toUpperCase() + p.slice(1)}</option>
                ))}
              </select>
              <Icon name="down" small />
            </b>
          </div>
          </div>
          {projects.some((p) => !p.archived) && (
            <>
              <label htmlFor="nt-project">Project</label>
              <div className="nt-select">
              <select
                id="nt-project"
                className="field"
                value={projectId}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  setSectionId("");
                }}
              >
                <option value="">None</option>
                {projects.filter((p) => !p.archived).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <Icon name="down" small />
              </div>
              {project && project.sections.length > 0 && (
                <>
                  <label htmlFor="nt-section">Section</label>
                  <div className="nt-select">
                  <select id="nt-section" className="field" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                    <option value="">No section</option>
                    {inOrder(project.sections).map((sec) => (
                      <option key={sec.id} value={sec.id}>{sec.name}</option>
                    ))}
                  </select>
                  <Icon name="down" small />
                  </div>
                </>
              )}
            </>
          )}
          <div className="dialog-actions">
            <button type="button" className="ghost" onClick={ui.closeNewTask}>Cancel</button>
            <button type="submit" className="btn" disabled={!ready || !title.trim()}>Add task</button>
          </div>
        </form>
      </div>
    </div>
    </Portal>
  );
}