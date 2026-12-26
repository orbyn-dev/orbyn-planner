import { useCallback, useMemo, useSyncExternalStore } from "react";
import { browserStorage } from "../lib/browserStorage";

/**
 * The projects chosen to follow on Today, kept on this device only (never on a server). Each planner has its own choice: per account
 * when signed in, otherwise for the planner of this device alone, because project ids mean nothing in another planner.
 */
export const MAX_FOLLOWED = 3;
export const followedKey = (accountId: string | null) => `orbyn-planner.followed-projects.${accountId ?? "local"}`;

/** Choices that storage refused, by key: they last for this visit only. */
const unsaved = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function load(accountId: string | null): string | null {
  const key = followedKey(accountId);
  try {
    return unsaved.get(key) ?? browserStorage.get(key);
  } catch {
    return null;
  }
}

function parse(raw: string | null): string[] | null {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string"))].slice(0, MAX_FOLLOWED) : null;
  } catch {
    return null;
  }
}

/** Ids of the followed projects, in order. Null until some are chosen; an empty list follows none. */
export const readFollowed = (accountId: string | null): string[] | null => parse(load(accountId));

export function writeFollowed(accountId: string | null, ids: readonly string[]): void {
  const key = followedKey(accountId);
  const value = JSON.stringify(ids);
  try {
    browserStorage.set(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
  listeners.forEach((listener) => listener());
}

/** Forgets a planner's choice (the planner is being removed from this browser). */
export function forgetFollowed(accountId: string | null): void {
  const key = followedKey(accountId);
  unsaved.delete(key);
  try {
    browserStorage.remove(key);
  } catch {
    // Storage is unavailable, so nothing was kept.
  }
  listeners.forEach((listener) => listener());
}

/** This device's planner was added to an account: its choice goes along, unless the account already has one. */
export function moveFollowedToAccount(accountId: string): void {
  const chosen = readFollowed(null);
  if (chosen && !readFollowed(accountId)) writeFollowed(accountId, chosen);
  forgetFollowed(null);
}

/** The choice for the planner that is open (see `usePlannerAccountId`), and a way to change it. */
export function useFollowedChoice(accountId: string | null): [string[] | null, (ids: readonly string[]) => void] {
  const raw = useSyncExternalStore(subscribe, () => load(accountId));
  const chosen = useMemo(() => parse(raw), [raw]);
  const choose = useCallback((ids: readonly string[]) => writeFollowed(accountId, ids), [accountId]);
  return [chosen, choose];
}
