import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { activityOf } from "../core/planner/activity";
import { isDesktop } from "../lib/platform";
import { usePlannerAccountId } from "./account";
import { DEFAULT_ASSISTANT, useAssistantProfile, type AssistantProfile } from "./assistantProfile";
import { decode, engineeringKey, load, subscribe } from "./engineeringStorage";

export interface AssistantIdentity extends Pick<AssistantProfile, "name" | "shape" | "color"> {
  status: "Here" | "Needs you" | "Paused";
}

export const AssistantContext = createContext<AssistantIdentity>(DEFAULT_ASSISTANT);
export const useAssistantIdentity = () => useContext(AssistantContext);

export function useShellAssistant(): AssistantIdentity {
  const { profile } = useAssistantProfile();
  const key = engineeringKey(usePlannerAccountId());
  const raw = useSyncExternalStore(subscribe, () => profile && isDesktop() ? load(key) : null);
  const needsYou = useMemo(() => {
    const app = decode(raw);
    return app && activityOf(app.snapshot.items, app.links).needsYou.length;
  }, [raw]);
  return useMemo<AssistantIdentity>(() => {
    if (!profile) return DEFAULT_ASSISTANT;
    const { name, shape, color, paused } = profile;
    return { name, shape, color, status: paused ? "Paused" : needsYou ? "Needs you" : "Here" };
  }, [profile, needsYou]);
}
