import type { PlannerStore, Task } from "../../core/planner/types";
import type { Proposal } from "./proposal";

export interface Applied {
  taskIds: string[];
  changed: number;
  undo(): { restored: number; kept: number };
}

interface Change {
  id: string;
  updatedAt: string;
  before: Pick<Task, "due" | "reminder"> | null;
}

export function applyProposal(store: PlannerStore, proposal: Proposal): Applied {
  let changed = 0;
  const changes: Change[] = [];
  const get = (id: string) => store.commands.ui.get(store.getState().tasks, id);

  for (const { taskId, title, projectId, due, wasDue, reminder, create } of proposal.rows) {
    if (taskId !== null) {
      const task = get(taskId);
      if (!task || task.done || task.repeat) continue;
      if (task.due !== wasDue) { changed++; continue; }
      const before = { due: task.due, reminder: task.reminder };
      store.updateTask(taskId, { due, reminder });
      const saved = get(taskId);
      if (saved) changes.push({ id: taskId, updatedAt: saved.updatedAt, before });
    } else if (create) {
      const { listId, priority, repeat } = create;
      const task = store.addTask({ title, projectId, due, reminder, listId: listId ?? undefined, priority, repeat });
      changes.push({ id: task.id, updatedAt: task.updatedAt, before: null });
    }
  }

  return {
    changed,
    taskIds: changes.map((change) => change.id),
    undo() {
      let restored = 0;
      for (const { id, updatedAt, before } of changes) {
        if (get(id)?.updatedAt !== updatedAt) continue;
        if (before) store.updateTask(id, before);
        else store.deleteTask(id);
        restored++;
      }
      return { restored, kept: changes.length - restored };
    },
  };
}
