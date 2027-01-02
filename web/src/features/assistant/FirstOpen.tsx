import { useState } from "react";
import type { AssistantIdentity } from "../../state/assistantIdentity";
import { useAssistantProfile } from "../../state/assistantProfile";
import { Identity } from "./Profile";

export function FirstOpen({ start }: { start: () => void }) {
  const { change } = useAssistantProfile();
  const [value, setValue] = useState<AssistantIdentity>({ name: "Orb", shape: "round", color: "ink", status: "Here" });
  const { name, shape, color } = value;
  return (
    <div className="pg assistant">
      <div className="ap-center">
        <h1>Meet your assistant</h1>
        <Identity value={value} change={patch => setValue({ ...value, ...patch, name: (patch.name ?? name).trim() || "Orb" })} />
        <button className="btn" onClick={() => { start(); change({ name, shape, color }); }}>Start with {name}</button>
      </div>
    </div>
  );
}
