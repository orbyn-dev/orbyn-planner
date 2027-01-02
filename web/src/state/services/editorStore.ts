import type { EventWriter, PlannerStore } from "../../core/planner/types";
import { CommandError, operationId } from "../../core/planner/commands";
import { LocalStore } from "../../data/local/LocalStore";
import { StaleOperation, type DatabaseStamp, type ApplyResult, type Persistence, type Snapshot } from "../../data/local/persistence";
import type { Binding, EditorRequest } from "./ownerClient";

// The public synchronous store generates optimistic identifiers. Replay the original
// method in the owner with the same entity IDs. Only the owner generates outbox keys.
export const methods = [
  "addTask", "updateTask", "setDone", "applyMerge", "deleteTask", "restoreTask", "purgeDeleted",
  "addTag", "updateTag", "deleteTag", "restoreTag", "setTaskTag", "addList", "updateList",
  "addProject", "updateProject", "addSection", "renameSection", "moveSection", "deleteSection",
  "saveEvents", "addEvent", "updateEvent", "deleteEvent", "restoreEvent", "addCalendar", "addSubscription",
  "updateCalendar", "replaceFeedEvents", "failSubscription",
] as const satisfies readonly (keyof PlannerStore)[];

type Method = typeof methods[number] | "create" | "complete" | "setReminder";
interface Intent { name: Method; args: unknown[]; ids: string[] }
export type StoreRequest =
  | { method: "snapshot" }
  | { method: "guard" }
  | { method: "changes"; since: DatabaseStamp }
  | { method: "read"; refs: Parameters<Persistence["read"]>[0] }
  | { method: "edit"; intent: Intent; expected: DatabaseStamp };

export type EditorCall = <T>(message: EditorRequest | StoreRequest) => Promise<T>;

function count(name: Method, args: unknown[]) {
  if (name === "saveEvents") return args.filter(edit => Array.isArray(edit) && edit[0] === "addEvent").length;
  if (name === "replaceFeedEvents") return Array.isArray(args[1]) ? args[1].length : -1;
  return name.startsWith("add") || name === "create" ? 1 : 0;
}

// Keep updates confined to fields that can actually be changed by PlannerStore.
// In particular a subscribed calendar cannot be turned into a writable one.
const updateFields: Partial<Record<Method, readonly string[]>> = {
  updateTask: ["title", "notes", "listId", "due", "priority", "checklist", "projectId", "sectionId",
    "repeat", "reminder", "completions", "done", "completedAt", "overrideOf", "status"],
  updateTag: ["name", "colour"],
  updateList: ["name", "colour"],
  updateProject: ["name", "colour", "goal", "archived"],
  updateCalendar: ["name", "colour", "visible"],
  updateEvent: ["title", "calendarId", "allDay", "start", "end", "place", "notes", "profile", "colour", "people", "reminder", "repeat", "overrideOf"],
};
function checkUpdate(name: Method, args: unknown[]) {
  if (name === "applyMerge" && (args.length !== 3 || !args.every(a => typeof a === "string" && a.length <= 1100)
    || !Number.isFinite(Date.parse(String(args[2]))))) throw new CommandError("invalid_input");
  if (name.startsWith("update") && (!args[1] || typeof args[1] !== "object" || Array.isArray(args[1])
    || Object.keys(args[1]).some(k => !updateFields[name]?.includes(k)))) {
    throw new CommandError("invalid_input");
  }
}

// A callback cannot cross the editor bridge. Record its synchronous writes in order,
// then let the owner validate and stage them in a single saveEvents transaction.
function recordEvents(stage: (events: EventWriter) => unknown, { args: edits, ids }: Intent) {
  return (events: EventWriter) => stage({
    getState: events.getState,
    addEvent(input, retryId) {
      const before = events.getState().events;
      const event = events.addEvent(input, retryId);
      if (retryId && before.includes(event)) return event;
      edits.push(["addEvent", structuredClone(input)]);
      ids.push(event.id);
      return event;
    },
    updateEvent(id, patch) { edits.push(["updateEvent", id, structuredClone(patch)]); events.updateEvent(id, patch); },
    deleteEvent(id) { edits.push(["deleteEvent", id]); events.deleteEvent(id); },
    restoreEvent(id) { edits.push(["restoreEvent", id]); events.restoreEvent(id); },
  });
}

function replayEvents(events: EventWriter, edits: unknown[]) {
  for (const edit of edits) {
    if (!Array.isArray(edit)) throw new CommandError("invalid_input");
    const [name, ...args]: unknown[] = edit;
    if (name !== "addEvent" && name !== "updateEvent" && name !== "deleteEvent" && name !== "restoreEvent") throw new CommandError("invalid_input");
    if (name === "addEvent" && args.length !== 1) throw new CommandError("invalid_input");
    checkUpdate(name, args);
    Reflect.apply(events[name], events, args);
  }
}

const permitted = new Set<string>([...methods, "create", "complete", "setReminder"]);
export function replayEditor(store: LocalStore, intent: Intent, allocate: (ids: string[]) => void) {
  const { name, args, ids } = intent;
  if (!permitted.has(name) || !Array.isArray(args) || !Array.isArray(ids) || ids.length !== count(name, args)
    || !ids.every(operationId) || new Set(ids).size !== ids.length) throw new CommandError("invalid_input");
  checkUpdate(name, args);
  if (ids.length) {
    const state = store.getState();
    const existing = new Set([...state.tasks, ...state.tags, ...state.lists, ...state.projects, ...state.events,
      ...state.calendars, ...state.outbox, ...state.projects.flatMap(p => p.sections)].map(row => row.id));
    if (ids.some(id => existing.has(id))) throw new CommandError("operation_conflict");
  }
  if (name === "saveEvents") {
    return store.saveEventBatch(events => {
      allocate([...ids]);
      try { replayEvents(events, args); }
      finally { allocate([]); }
    }).then(batch => batch.receipt);
  }
  allocate([...ids]);
  try {
    if (name === "create" || name === "complete" || name === "setReminder") {
      return Reflect.apply(store.commands.ui[name], store.commands.ui, args);
    }
    return Reflect.apply(store[name], store, args);
  } finally { allocate([]); }
}

/** A transient React projection. It has no IDB connection, broadcast writer or local sync engine. */
export function editorStore(binding: Binding, call: EditorCall) {
  let active: Intent | undefined;
  const refuse = async (): Promise<never> => { throw new CommandError("unavailable"); };
  const persistence: Persistence = {
    durable: true, setHandlers() {}, acknowledge: refuse, apply: refuse,
    load: () => call<Snapshot>({ method: "snapshot" }),
    changes: since => call<ApplyResult>({ method: "changes", since }),
    read: refs => call<ApplyResult>({ method: "read", refs }),
    captureEditorWrite: () => {
      if (!active) throw new CommandError("unavailable");
      // Each queued booking owns its intent. Its stage fills the operations and IDs later.
      const intent = active.name === "saveEvents" ? active : structuredClone(active);
      if (intent.name !== "saveEvents") intent.ids = intent.ids.slice(0, count(intent.name, intent.args));
      return async expected => {
        try { return await call<ApplyResult>({ method: "edit", intent, expected }); }
        catch (error) {
          if (error instanceof CommandError && error.code === "stale_revision") throw new StaleOperation();
          throw error;
        }
      };
    },
  };
  const projection = new LocalStore({ persistence, broadcast: false, newId() {
    const id = crypto.randomUUID();
    active?.ids.push(id);
    return id;
  } });
  function wrap<T extends object>(target: T, names: readonly string[]): T {
    const result = new Proxy(target, {
      get(object, key) {
        const value = Reflect.get(object, key);
        if (typeof value !== "function" || typeof key !== "string" || !names.includes(key)) return typeof value === "function" ? value.bind(object) : value;
        return (...args: unknown[]) => {
          const before = active;
          active = { name: key as Method, args: key === "saveEvents" ? [] : structuredClone(args), ids: [] };
          try {
            if (key === "saveEvents") return projection.saveEvents(recordEvents(args[0] as (events: EventWriter) => unknown, active));
            return Reflect.apply(value, object, args);
          } finally { active = before; }
        };
      },
    });
    return result;
  }
  const ui = projection.commands.ui;
  Object.assign(projection.commands, {
    profileId: binding.profile,
    ui: wrap(ui, ["create", "complete", "setReminder"]),
    dispatch: refuse,
    get: (profile: string, taskId: string) => profile === binding.profile ? call({ method: "get", taskId }) : refuse(),
    execute: (request: Parameters<PlannerStore["commands"]["execute"]>[0]) => call({ method: "execute", request }),
  });
  return wrap(projection, methods);
}
