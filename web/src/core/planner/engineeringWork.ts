import { dateKey } from "./dates";
import type { Task } from "./types";

const states = ["running", "open", "needs_you", "merged", "closed", "failed"] as const;
export type WorkState = typeof states[number];
export interface WorkItem {
  key: string;
  projectId: string;
  kind: "pull" | "thread";
  title: string;
  state: WorkState;
  number: number | null;
  url: string | null;
  updatedAt: string;
  mergedAt: string | null;
}
export interface EngineeringSnapshot {
  generatedAt: string;
  projects: { id: string; name: string }[];
  items: WorkItem[];
  truncated: boolean;
}
export interface EngineeringLinks {
  projects: Record<string, string>;
  items: Record<string, string>;
  applied: string[];
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 512): v is string => typeof v === "string" && v.length <= max && !!v.trim();
const instant = (v: unknown): v is string => text(v, 48)
  && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v.slice(0, 10)).toISOString().startsWith(v.slice(0, 10));

function https(value: string | null) {
  if (!value || !/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

export function parseSnapshot(value: unknown): EngineeringSnapshot | null {
  if (!object(value) || value.version !== 1 || !instant(value.generated_at) || typeof value.truncated !== "boolean"
    || !Array.isArray(value.projects) || value.projects.length > 2000
    || !Array.isArray(value.items) || value.items.length > 200) return null;
  const projects = new Map<string, string>();
  for (const p of value.projects) {
    if (!object(p) || !text(p.id) || p.id in Object.prototype || projects.has(p.id) || !text(p.name)) return null;
    projects.set(p.id, p.name);
  }
  const items = new Map<string, WorkItem>();
  for (const i of value.items) {
    if (!object(i) || !text(i.key, 1024) || items.has(i.key) || !text(i.project_id) || !projects.has(i.project_id)
      || (i.kind !== "thread" && i.kind !== "pull") || !i.key.startsWith(i.kind + ":") || i.key.length <= i.kind.length + 1 || !text(i.title, 4096)
      || !states.some(state => state === i.state) || !instant(i.updated_at)
      || (i.merged_at !== null && !instant(i.merged_at)) || (i.url !== null && !text(i.url, 4096))
      || (i.number !== null && (typeof i.number !== "number" || !Number.isSafeInteger(i.number) || i.number <= 0))
      || (i.kind === "pull" && i.number === null)
      || (i.kind === "thread" && (i.number !== null || i.url !== null || i.merged_at !== null || i.state === "merged"))) return null;
    items.set(i.key, { key: i.key, projectId: i.project_id, kind: i.kind, title: i.title, state: i.state as WorkState,
      number: i.number, url: https(i.url), updatedAt: i.updated_at, mergedAt: i.merged_at });
  }
  return { generatedAt: value.generated_at, truncated: value.truncated, items: [...items.values()],
    projects: Array.from(projects, ([id, name]) => ({ id, name })) };
}

export function mergesToApply(links: EngineeringLinks, snapshot: EngineeringSnapshot, tasks: readonly Task[]) {
  const open = new Set(tasks.filter(t => !t.done && !t.repeat && !t.deletedAt).map(t => t.id));
  return snapshot.items.flatMap(({ key, kind, state, projectId }) => {
    const taskId = links.items[key];
    return taskId && links.projects[projectId] && kind === "pull" && state === "merged"
      && !links.applied.includes(key) && open.has(taskId) ? [{ taskId, key }] : [];
  });
}

export function unplannedWork(links: EngineeringLinks, snapshot: EngineeringSnapshot, day: string) {
  return snapshot.items.filter(i => {
    const at = i.state === "merged" ? i.mergedAt : i.updatedAt;
    return links.projects[i.projectId] && !links.items[i.key] && at && dateKey(new Date(at)) === day;
  });
}
