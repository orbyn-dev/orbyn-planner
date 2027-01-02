import { compilePlan, inspectEvent } from "../../core/planner/schedule";
import { object, permitCalendar } from "../../core/planner/domain";
import { progressFor, progressReply } from "../../core/planner/progressView";
import { storedDays } from "./dayRecords";
import { changeJob, jobKey, reconcile } from "./reminderJobs";
import { CommandError, due, operationId, validText } from "../../core/planner/commands";
import { inOrder } from "../../core/planner/order";
import { PRIORITIES, type Project, type CalendarEvent, type TaskList, type Tag } from "../../core/planner/types";
import { viewOf } from "../../core/planner/records";
import type { BridgeCall, PlannerMutation, Task } from "../../core/planner/types";
interface DatabaseStamp { generation: string; revision: number }

export const GRANT_SLOT = "planner-mcp-v1";
export const PREVIEW_SLOT = "planner-plan-preview-v1";
export interface Preview {
  id: string;
  digest: string;
  scope: string;
  revision: string;
  expires: number;
}

// Digest before opening IDB. Key order is insignificant, array order is significant.
export async function digestOf(value: unknown) {
  const json = JSON.stringify(value, (_, field) => field && typeof field === "object" && !Array.isArray(field)
    ? Object.fromEntries(Object.keys(field).sort().map(k => [k, field[k]])) : field);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}

export interface Grant {
  loginBinding?: string;
  calendarAccess?: boolean;
  projects?: string[];
  tags?: string[];
  create?: boolean;
  id: string;
  profile: string;
  generation: string;
  lists: string[];
  calendars: string[];
  write: boolean;
  expires: number;
}

export interface Access {
  loginBinding?: string;
  grant: string;
  profile: string;
  signal: AbortSignal;
}

export function checkAccess(value: unknown, access: Access, stamp: DatabaseStamp, write: boolean): Grant {
  const grant = value as Grant | undefined;
  if (access.signal.aborted) throw new CommandError("cancelled");
  if (!grant || grant.loginBinding !== access.loginBinding || grant.id !== access.grant || grant.profile !== access.profile || grant.generation !== stamp.generation) throw new CommandError("grant_revoked");
  if (Date.now() >= grant.expires) throw new CommandError("grant_expired");
  if (write && !grant.write) throw new CommandError("scope_denied");
  return grant;
}

export function grantRequest(tx: IDBTransaction) {
  return tx.objectStore("meta").get(GRANT_SLOT);
}

export function cancelTransaction(tx: IDBTransaction, signal: AbortSignal) {
  const abort = () => { try { tx.abort(); } catch { /* Already committed. */ } };
  signal.addEventListener("abort", abort, { once: true });
  const clear = () => signal.removeEventListener("abort", abort);
  tx.addEventListener("abort", clear);
  tx.addEventListener("complete", clear);
  if (signal.aborted) abort();
}

function ids(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 64 && value.every(validText);
}

// Never forward a raw record, opaque extensions, project data or linked account metadata.
function projection(task: Task, scope: Grant) {
  const { id, title, listId, notes, due, done, priority, reminder } = task;
  const rule = task.repeat?.repeat;
  const recurrence = task.repeat && rule ? {
    start: task.repeat.start, skipped: task.repeat.skipped,
    rule: { frequency: rule.frequency, interval: rule.interval, weekdays: rule.weekdays,
      end: rule.end.type === "never" ? { type: "never" } : { type: rule.end.type, value: rule.end.value } },
  } : null;
  return { task_id: id, title, list_id: listId, notes, due, done, priority, reminder,
    ...(task.projectId && scope.projects?.includes(task.projectId) ? { project_id: task.projectId, section_id: task.sectionId } : {}),
    tags: task.tags.filter(id => scope.tags?.includes(id)),
    recurrence,
    checklist: inOrder(task.checklist).map(({ id, title, done, order }) => ({ entry_id: id, title, done, order })) };
}

/** Scope changes and reads serialize with writes on meta. No awaited work inside IDB callbacks. */
export async function bridgeRead(db: IDBDatabase, call: BridgeCall, signal: AbortSignal, generation?: string,
  pulse?: { at: number; enabled: boolean }, loginBinding?: string): Promise<unknown> {
  const { action, args, profile, grant } = call;
  const change = action === "reminder.snooze" || action === "reminder.dismiss";
  const control = change || action === "pair" || action === "revoke" || action === "plan.preview";
  const digest = action === "plan.preview" ? await digestOf(args.plan) : change ? await digestOf({ action, args }) : "";
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["meta", "lists", "calendars", "events", "tasks", "projects", "tags", ...(change ? ["commands"] : [])], control ? "readwrite" : "readonly", change ? { durability: "strict" } : undefined);
    let result: unknown;
    let failure: unknown;
    const fail = (error: unknown) => { failure = error; tx.abort(); };
    tx.onabort = () => reject(signal.aborted ? new CommandError("cancelled") : failure ?? new CommandError("persistence_failed"));
    // The transaction serializes grant changes, but wall time can advance
    // during a long cursor scan. Recheck before releasing a read result.
    let readExpires: number | undefined;
    tx.oncomplete = () => {
      if (!control && signal.aborted) return reject(new CommandError("cancelled"));
      if (readExpires !== undefined && Date.now() >= readExpires) return reject(new CommandError("grant_expired"));
      resolve(result);
    };
    const meta = tx.objectStore("meta");
    const stampRequest = meta.get("stamp");
    const current = grantRequest(tx);
    current.onsuccess = () => {
      const stamp = stampRequest.result as DatabaseStamp;
      const access = { profile, grant, signal, loginBinding };
      try {
        if (generation && stamp?.generation !== generation) throw new CommandError("unavailable");
        if (action === "pair") {
          const { lists, calendars, write, expires, projects = [], tags = [], create = false, calendar_access: calendarAccess = false } = args;
          if (typeof calendarAccess !== "boolean") throw new CommandError("invalid_input");
          if (!ids(projects) || !ids(tags) || typeof create !== "boolean" || (create && !write)) throw new CommandError("invalid_input");
          if (!ids(lists) || !lists.length || !ids(calendars) || typeof write !== "boolean" ||
            typeof expires !== "number" || !Number.isSafeInteger(expires) || expires <= Date.now() || expires > Date.now() + 86_400_000)
            throw new CommandError("invalid_input");
          const scope: Grant = { id: grant, profile, loginBinding, generation: stamp.generation, lists, calendars, write, expires, projects, tags, create, calendarAccess };
          for (const [name, keys] of [["lists", lists], ["calendars", calendars], ["projects", projects], ["tags", tags]] as const) {
            for (const id of keys) {
              const request = tx.objectStore(name).get(id);
              request.onsuccess = () => {
                if (!request.result || request.result.deletedAt || (name === "calendars" && request.result.kind.type !== "local")) fail(new CommandError("scope_denied"));
              };
            }
          }
          meta.delete(PREVIEW_SLOT);
          meta.put(scope, GRANT_SLOT);
          result = { paired: true };
          return;
        }
        if (action === "revoke") {
          if (current.result?.id !== grant || current.result.profile !== profile) throw new CommandError("grant_revoked");
          meta.delete(PREVIEW_SLOT);
          meta.delete(GRANT_SLOT);
          result = { revoked: true };
          return;
        }
        const scope = checkAccess(current.result, access, stamp, change || action === "plan.preview");
        if (!control) readExpires = scope.expires;
        const revision = `${stamp.generation}:${stamp.revision}`;
        if (change || action === "reminder.status") {
          const snooze = action === "reminder.snooze";
          object(args, ["task_id", ...(change ? ["operation_id", "occurrence_id"] : []), ...(snooze ? ["minutes"] : [])]);
          const { task_id: id, operation_id: op, occurrence_id: occurrence, minutes } = args;
          if (!validText(id) || (change && (!operationId(op) || !operationId(occurrence))) ||
              (snooze && (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440)))
            throw new CommandError("invalid_input");
          if (change && !generation) throw new CommandError("unavailable");
          const log = change ? tx.objectStore("commands") : undefined;
          const previous = log?.get(op as string);
          const task = tx.objectStore("tasks").get(id);
          const row = meta.get(jobKey(id));
          row.onsuccess = () => {
            try { checkAccess(scope, access, stamp, change); }
            catch (error) { return fail(error); }
            const raw = task.result as Task | undefined;
            if (!raw || raw.deletedAt !== null || !scope.lists.includes(raw.listId)) return fail(new CommandError("scope_denied"));
            const saved = previous?.result;
            if (saved) {
              if (!saved.reminder || saved.digest !== digest) return fail(new CommandError("operation_conflict"));
              if (saved.grant !== grant || !scope.lists.includes(saved.sourceList)) return fail(new CommandError("scope_denied"));
              result = saved.reminder;
              return;
            }
            const job = reconcile(viewOf("task", raw) as Task, row.result);
            const available = job && row.result?.occurrence === job.occurrence;
            if (change && (!available || job.occurrence !== occurrence || job.state === "dismissed"))
              return fail(new CommandError("stale_revision"));
            const next = available && generation ? (change ? changeJob(job, Date.now(), snooze ? minutes as number : undefined) : job) : undefined;
            result = { task_id: id, delivery: next?.state ?? (job ? "pending_worker" : "inactive"),
              worker: !generation || !pulse || Math.abs(Date.now() - pulse.at) > 30000 ? "unavailable" : pulse.enabled ? "running" : "disabled",
              ...(next ? { occurrence_id: next.occurrence, scheduled_at: new Date(next.at).toISOString() } : {}),
              ...(change ? { local: "saved", sync: "not_applicable" } : {}) };
            if (next && log) {
              meta.put(next, jobKey(id));
              log.put({ grant, sourceList: raw.listId, digest, reminder: result }, op as string);
            }
          };
          return;
        }
        if (action === "event.get") {
          if (!validText(args.event_id)) throw new CommandError("invalid_input");
          const req = tx.objectStore("events").get(args.event_id);
          req.onsuccess = () => {
            const row = req.result as CalendarEvent | undefined;
            if (!row || row.deletedAt || row.readOnly || !scope.calendarAccess || !scope.calendars.includes(row.calendarId))
              return fail(new CommandError("scope_denied"));
            const calendar = tx.objectStore("calendars").get(row.calendarId);
            calendar.onsuccess = () => {
              try {
                if (!calendar.result) throw new CommandError("scope_denied");
                permitCalendar(row.calendarId, scope, [calendar.result]);
                result = { revision, event: inspectEvent(viewOf("event", row) as CalendarEvent, args) };
              } catch (e) { fail(e); }
            };
          };
          return;
        }
        if (action === "plan.preview") {
          object(args, ["plan"]);
          const lists = tx.objectStore("lists").getAll();
          const projects = tx.objectStore("projects").getAll();
          const calendars = tx.objectStore("calendars").getAll();
          calendars.onsuccess = () => {
            try {
              compilePlan(args.plan, grant, scope, { lists: lists.result, calendars: calendars.result,
                projects: projects.result.map(p => viewOf("project", p) as Project) }, new Date().toISOString(), () => crypto.randomUUID());
              checkAccess(scope, access, stamp, true);
              const expires = Math.min(scope.expires, Date.now() + 300_000);
              const id = crypto.randomUUID();
              result = { preview_id: id, digest, expires, revision, plan: args.plan };
              // Engineering caps tool text by UTF-8 bytes. Never issue a token for a clipped approval.
              if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 256 * 1024) {
                throw new CommandError("message_too_large");
              }
              meta.put({ id, digest, scope: JSON.stringify(scope), revision, expires } satisfies Preview, PREVIEW_SLOT);
            } catch (e) { fail(e); }
          };
          return;
        }
        if (action === "organization.get") {
          if (Object.keys(args).length) throw new CommandError("invalid_input");
          const lists: unknown[] = [], projects: unknown[] = [], tags: unknown[] = [];
          result = { revision, lists, projects, tags };
          for (const id of scope.lists) {
            const req = tx.objectStore("lists").get(id);
            req.onsuccess = () => {
              if (!req.result) return;
              const { name, colour } = req.result as TaskList;
              lists.push({ list_id: id, name, colour });
            };
          }
          for (const id of scope.projects ?? []) {
            const req = tx.objectStore("projects").get(id);
            req.onsuccess = () => {
              if (!req.result) return;
              const { name, colour, goal, archived, sections } = viewOf("project", req.result) as Project;
              projects.push({ project_id: id, name, colour, goal, archived,
                sections: inOrder(sections).map(s => ({ section_id: s.id, name: s.name })) });
            };
          }
          for (const id of scope.tags ?? []) {
            const req = tx.objectStore("tags").get(id);
            req.onsuccess = () => {
              if (!req.result || req.result.deletedAt) return;
              const { name, colour } = req.result as Tag;
              tags.push({ tag_id: id, name, colour });
            };
          }
          return;
        }
        const tasks = tx.objectStore("tasks");
        if (action === "progress.get") {
          object(args, []);
          const rows: Task[] = [];
          const cursor = tasks.openCursor();
          cursor.onsuccess = () => {
            try {
              if (cursor.result) {
                rows.push(viewOf("task", cursor.result.value) as Task);
                cursor.result.continue();
                return;
              }
              const days = storedDays(profile === "device" ? null : profile);
              // No revision: it moves with changes in lists this grant cannot see.
              result = progressReply(progressFor(days, rows, scope.lists, new Date()), scope.projects ?? []);
              if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 256 * 1024) throw new CommandError("message_too_large");
            } catch (error) { fail(error); }
          };
          return;
        }
        if (action === "task.get" && validText(args.task_id)) {
          object(args, ["task_id"]);
          const request = tasks.get(args.task_id);
          request.onsuccess = () => {
            const raw = request.result as Task | undefined;
            if (!raw || raw.deletedAt !== null || !scope.lists.includes(raw.listId)) return fail(new CommandError("scope_denied"));
            result = { revision, task: projection(viewOf("task", raw) as Task, scope) };
          };
          return;
        }
        if (action !== "task.search") throw new CommandError("invalid_input");
        const { query = "", list_id, done, limit = 25, project_id, tag_id, priority, date } = args;
        if (Object.keys(args).some(key => !["query", "list_id", "done", "limit", "project_id", "tag_id", "priority", "date"].includes(key))
          || priority !== undefined && !PRIORITIES.some(p => p === priority)) throw new CommandError("invalid_input");
        if (date !== undefined) {
          try { if (typeof date !== "string" || date.length !== 10) throw new Error(); due(date); }
          catch { throw new CommandError("invalid_date"); }
        }
        if (project_id !== undefined && (!validText(project_id) || !scope.projects?.includes(project_id))
          || tag_id !== undefined && (!validText(tag_id) || !scope.tags?.includes(tag_id))) throw new CommandError("scope_denied");
        if (typeof query !== "string" || typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
          done !== undefined && typeof done !== "boolean") throw new CommandError("invalid_input");
        if (list_id !== undefined && (!validText(list_id) || !scope.lists.includes(list_id))) throw new CommandError("scope_denied");
        const matches: unknown[] = [];
        result = { revision, tasks: matches };
        const cursor = tasks.openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          const t = row.value as Task;
          if (scope.lists.includes(t.listId) && t.deletedAt === null && (!list_id || t.listId === list_id) &&
            (!date || t.due?.slice(0, 10) === date) && (!priority || t.priority === priority) &&
            (!project_id || t.projectId === project_id) && (!tag_id || (viewOf("task", t) as Task).tags.includes(tag_id)) &&
            (done === undefined || t.done === done) && t.title.toLowerCase().includes(query.toLowerCase()))
            matches.push({ task_id: t.id, title: t.title, list_id: t.listId, done: t.done, due: t.due });
          if (matches.length < limit) row.continue();
        };
      } catch (error) { fail(error); }
    };
    cancelTransaction(tx, signal);
  });
}

export function mutation(call: BridgeCall): PlannerMutation {
  const { operation_id, revision, ...args } = call.args;
  if (call.action === "task.create" && typeof args.due === "string") {
    try { due(args.due); } catch { throw new CommandError("invalid_date"); }
  }
  return { version: 1, profile_id: call.profile, command: call.action, operation_id, args,
    ...(revision === undefined ? {} : { revision }) } as PlannerMutation;
}
