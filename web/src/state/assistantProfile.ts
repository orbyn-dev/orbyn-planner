import { useCallback, useMemo, useSyncExternalStore } from "react";
import { usePlannerAccountId } from "./account";
import { forgetAssistantProfile, load, profileKey, save, subscribe } from "./assistantProfileStorage";

export { forgetAssistantProfile };

export type Level = "free" | "ask" | "say" | "me";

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
    name: typeof name === "string" && name.trim() ? [...name.trim()].slice(0, 16).join("").trimEnd() : "Orb",
    shape: shape === "soft" || shape === "wide" || shape === "drop" ? shape : "round",
    color: color === "blue" || color === "green" || color === "violet" || color === "orange" ? color : "ink",
    rules: { remind: level(rules?.remind), move: level(rules?.move) },
    speak: value.speak === "need" ? "need" : "never",
    paused: value.paused === true,
    schedule: { morning: schedule?.morning === true, evening: schedule?.evening === true },
    ran: ran && typeof ran === "object" && !Array.isArray(ran)
      ? Object.fromEntries(Object.entries(ran).filter(([, day]) => typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)))
      : {},
    notes: Array.isArray(notes) ? notes.filter(note => note && typeof note.id === "string"
      && typeof note.text === "string" && typeof note.at === "string") : [],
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

export function moveAssistantProfileToAccount(accountId: string): void {
  const device = parse(load(profileKey(null)));
  const key = profileKey(accountId);
  if (device && !parse(load(key))) save(key, JSON.stringify(device));
  forgetAssistantProfile(null);
}
