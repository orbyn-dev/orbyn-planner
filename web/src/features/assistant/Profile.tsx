import { useState } from "react";
import { isDesktop } from "../../lib/platform";
import type { AssistantIdentity } from "../../state/assistantIdentity";
import { useAssistantProfile, type Level } from "../../state/assistantProfile";
import { Icon } from "../../ui/primitives/Icon";
import { colors, Face, shapes } from "../../ui/product/Face";

type Look = Pick<AssistantIdentity, "name" | "shape" | "color">;
const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function Identity({ value, change }: { value: AssistantIdentity; change: (patch: Partial<Look>) => void }) {
  const [draft, setDraft] = useState<string>();
  return (
    <div className="ap-look">
      <Face {...value} />
      <div>
        <label>Name <input maxLength={16} value={draft ?? value.name} onBlur={() => setDraft(undefined)}
          onChange={e => { setDraft(e.target.value); change({ name: e.target.value }); }} /></label>
        <div>{(Object.keys(shapes) as Look["shape"][]).map(shape =>
          <button key={shape} aria-label={label(shape)} aria-pressed={value.shape === shape} onClick={() => change({ shape })}>
            <Face shape={shape} color="ink" status="Here" />
          </button>)}</div>
        <div>{(Object.keys(colors) as Look["color"][]).map(color =>
          <button key={color} aria-label={label(color)} aria-pressed={value.color === color} onClick={() => change({ color })}>
            <i style={{ background: colors[color] }} />
          </button>)}</div>
      </div>
    </div>
  );
}

const levels: Record<Level, string> = {
  free: "Without asking", ask: "Ask me first", say: "Only when I say so", me: "Leave it to me",
};

export function Profile({ value, close }: { value: AssistantIdentity; close: () => void }) {
  const { profile, change } = useAssistantProfile();
  if (!profile) return null;
  const { rules, paused, schedule, speak } = profile;
  return (
    <aside className="ap-profile" aria-label={"About " + value.name} onKeyDown={e => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    }}>
      <div className="ap-line">
        <button autoFocus className="ghost" aria-label="Back" onClick={close}><Icon name="left" /></button>
        <h2 className="ap-name">About {value.name}</h2>
        <button className="ghost" onClick={() => change({ paused: !paused })}>{paused ? "Resume" : "Pause"}</button>
      </div>
      <Identity value={value} change={change} />
      <h3 className="ledger-heading">What it may do</h3>
      {(["remind", "move"] as const).map(key => {
        const name = key === "remind" ? "Set reminders" : "Move tasks";
        return <div className="ap-line" key={key}>
          <span>{name}</span>
          <label className="ghost ap-reminder">
            <Icon name="down" small />{levels[rules[key]]}
            <select aria-label={name} value={rules[key]} onChange={e => change({ rules: { ...rules, [key]: e.target.value as Level } })}>
              {Object.entries(levels).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </label>
        </div>;
      })}
      <h3 className="ledger-heading">When it speaks first</h3>
      <div className="ap-line">
        <span>Messages</span>
        <label className="ghost ap-reminder">
          <Icon name="down" small />{speak === "need" ? "When something needs me" : "Never"}
          <select aria-label="Messages" value={speak} onChange={e => change({ speak: e.target.value === "need" ? "need" : "never" })}>
            <option value="need">When something needs me</option>
            <option value="never">Never</option>
          </select>
        </label>
      </div>
      <small>Never stops only messages before events. Scheduled messages have their own switches.</small>
      <h3 className="ledger-heading">Scheduled</h3>
      {(["morning", "evening"] as const).map(key => {
        const name = key === "morning" ? "Morning plan" : "Evening review";
        const action = schedule[key] ? "Turn off" : "Turn on";
        return <div className="ap-line" key={key}>
          <span>{name}<br /><small>{key === "morning" ? "Weekdays 08:30" : "Every day 18:30"}</small></span>
          <button className="ghost" aria-label={action + " " + name}
            onClick={() => change({ schedule: { ...schedule, [key]: !schedule[key] } })}>{action}</button>
        </div>;
      })}
      <small>Pause stops all these messages. Work in Engineering continues.</small>
      <h3 className="ledger-heading">Where it runs</h3>
      <div className="ap-line"><span>{isDesktop() ? "This computer" : "This browser"}</span><small>Only while Planner is open</small></div>
    </aside>
  );
}
