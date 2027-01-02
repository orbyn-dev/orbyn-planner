import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { activityOf } from "../core/planner/activity";
import { isDesktop } from "../lib/platform";
import { usePlannerAccountId } from "./account";
import { useAssistantProfile, type AssistantProfile } from "./assistantProfile";
import { decode, engineeringKey, load, subscribe } from "./engineeringStorage";

export interface AssistantIdentity extends Pick<AssistantProfile, "name" | "shape" | "color"> {
  status: "Here" | "Needs you" | "Paused";
}

export const AssistantContext = createContext<AssistantIdentity | null>(null);
export const useAssistantIdentity = () => useContext(AssistantContext);

export function useShellAssistant(): AssistantIdentity | null {
  const { profile } = useAssistantProfile();
  const key = engineeringKey(usePlannerAccountId());
  const raw = useSyncExternalStore(subscribe, () => profile && isDesktop() ? load(key) : null);
  const needsYou = useMemo(() => {
    const app = decode(raw);
    return app && activityOf(app.snapshot.items, app.links).needsYou.length;
  }, [raw]);
  return useMemo<AssistantIdentity | null>(() => {
    if (!profile) return null;
    const { name, shape, color, paused } = profile;
    return { name, shape, color, status: paused ? "Paused" : needsYou ? "Needs you" : "Here" };
  }, [profile, needsYou]);
}
