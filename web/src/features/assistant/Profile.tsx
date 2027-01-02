import { useState } from "react";
import { isDesktop } from "../../lib/platform";
import type { AssistantIdentity } from "../../state/assistantIdentity";
import { useAssistantProfile } from "../../state/assistantProfile";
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

export function Profile({ value, close }: { value: AssistantIdentity; close: () => void }) {
  const { change } = useAssistantProfile();
  return (
    <aside className="ap-profile" aria-label={"About " + value.name} onKeyDown={e => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    }}>
      <div className="ap-line">
        <button autoFocus className="ghost" aria-label="Back" onClick={close}><Icon name="left" /></button>
        <h2 className="ap-name">About {value.name}</h2>
      </div>
      <Identity value={value} change={change} />
      <h3 className="ledger-heading">Where it runs</h3>
      <div className="ap-line"><span>{isDesktop() ? "This computer" : "This browser"}</span><small>Only while Planner is open</small></div>
    </aside>
  );
}
