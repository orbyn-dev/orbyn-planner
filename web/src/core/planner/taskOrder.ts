import { compareDue } from "./dates";
import { PRIORITIES, type Task } from "./types";

/** Earlier due date (undated last), then higher priority, title and id. */
export const byTies = (a: Task, b: Task) =>
  compareDue(a.due, b.due) || PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
