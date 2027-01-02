import { useCallback, useMemo, useSyncExternalStore } from "react";
import { usePlannerAccountId } from "./account";
import { forgetAssistantProfile, load, profileKey, save, subscribe } from "./assistantProfileStorage";

export { forgetAssistantProfile };

export const DEFAULT_ASSISTANT = { name: "Orb", shape: "round", color: "ink", status: "Here" } as const;

export type Level = "free" | "ask" | "say" | "me";

const MAX_NOTES = 50;

export interface AssistantProfile {
  name: string;
  shape: "round" | "soft" | "wide" | "drop";
  color: "ink" | "blue" | "green" | "violet" | "orange";
  rules: { remind: Level; move: Level };
  speak: "need" | "never";
  paused: boolean;
  schedule: { morning: boolean; evening: boolean };
  ran: Record<string, string>;
  notes: { id: string; text: string; at: string }[];
}

function level(value: unknown): Level {
  return value === "free" || value === "say" || value === "me" ? value : "ask";
}

function normalize(value: Partial<AssistantProfile>): AssistantProfile {
  const { name, shape, color, rules, schedule, ran, notes } = value;
  return {
    name: typeof name === "string" && name.trim() ? [...name.trim()].slice(0, 16).join("").trimEnd() : DEFAULT_ASSISTANT.name,
    shape: shape === "soft" || shape === "wide" || shape === "drop" ? shape : DEFAULT_ASSISTANT.shape,
    color: color === "blue" || color === "green" || color === "violet" || color === "orange" ? color : DEFAULT_ASSISTANT.color,
    rules: { remind: level(rules?.remind), move: level(rules?.move) },
    speak: value.speak === "need" ? "need" : "never",
    paused: value.paused === true,
    schedule: { morning: schedule?.morning === true, evening: schedule?.evening === true },
    ran: ran && typeof ran === "object" && !Array.isArray(ran)
      ? Object.fromEntries(Object.entries(ran).filter(([, day]) => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)))
      : {},
    notes: Array.isArray(notes) ? notes.filter(note => note && typeof note.id === "string"
      && typeof note.text === "string" && note.text.trim() && [...note.text].length <= 200
      && typeof note.at === "string" && Number.isFinite(Date.parse(note.at)))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, MAX_NOTES) : [],
  };
}

function parse(raw: string | null): AssistantProfile | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? normalize(value) : null;
  } catch {
    return null;
  }
}

export function readAssistantProfile(account: string | null) {
  return parse(load(profileKey(account)));
}

type Note = AssistantProfile["notes"][number];

export async function changeNote(account: string | null, change: Note | { forget: string }) {
  const key = profileKey(account);
  function update(): Note | "long" | "full" | "forgotten" | null {
    const profile = readAssistantProfile(account);
    if (!profile) return null;
    if ("forget" in change) {
      profile.notes = profile.notes.filter(n => n.id !== change.forget);
    } else {
      if ([...change.text].length > 200) return "long";
      const existing = profile.notes.find(n => n.text.toLowerCase() === change.text.toLowerCase());
      if (existing) return existing;
      if (profile.notes.length >= MAX_NOTES) return "full";
      profile.notes.push(change);
    }
    if (!save(key, JSON.stringify(profile), false)) return null;
    return "forget" in change ? "forgotten" : change;
  }
  return navigator.locks ? navigator.locks.request(key, update).catch(() => null) : update();
}

export function useAssistantProfile() {
  const key = profileKey(usePlannerAccountId());
  const raw = useSyncExternalStore(subscribe, () => load(key));
  const profile = useMemo(() => parse(raw), [raw]);
  const change = useCallback((patch: Partial<AssistantProfile>) => {
    const latest = parse(load(key));
    save(key, JSON.stringify(normalize({ speak: "need", ...latest, ...patch })));
  }, [key]);
  return { profile, change };
}

/**
 * The account keeps its own name, look and rules, and gains the device's notes, newest first while there is room.
 * Notes that do not fit stay on the device. Returns how many stayed.
 */
export function moveAssistantProfileToAccount(accountId: string): number {
  const device = readAssistantProfile(null);
  if (!device) {
    forgetAssistantProfile(null);
    return 0;
  }
  const account = readAssistantProfile(accountId);
  const known = new Set(account?.notes.map(n => n.text.toLowerCase()));
  const extra = account ? device.notes.filter(n => !known.has(n.text.toLowerCase())) : device.notes;
  const from = Math.max(0, extra.length - (MAX_NOTES - (account?.notes.length ?? 0)));
  const next = account ? { ...account, notes: [...account.notes, ...extra.slice(from)] } : device;
  if (!save(profileKey(accountId), JSON.stringify(next), false)) return device.notes.length;
  const left = extra.slice(0, from);
  if (left.length) save(profileKey(null), JSON.stringify({ ...device, notes: left }));
  else forgetAssistantProfile(null);
  return left.length;
}
