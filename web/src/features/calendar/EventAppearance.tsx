import { useId } from "react";
import { LIST_COLOURS, type ListColour } from "../../core/planner/types";
import { Swatch } from "../../ui/product/Swatch";

const NAMES: Record<ListColour, string> = { c1: "Blue", c2: "Green", c3: "Purple", c4: "Orange" };

export function EventColourPicker({ value, onChange, disabled = false, label = "Event color" }: { value: ListColour | null; onChange: (value: ListColour | null) => void; disabled?: boolean; label?: string }) {
  return <div className="kv event-colour-row"><span>{label}</span><span role="radiogroup" aria-label={label} className="colours">
    <button type="button" role="radio" className="pill" aria-checked={value === null} disabled={disabled} onClick={() => onChange(null)}>Calendar</button>
    {LIST_COLOURS.map((colour) => <button key={colour} type="button" role="radio" className="colour-btn" aria-label={NAMES[colour]} aria-checked={value === colour} disabled={disabled} onClick={() => onChange(colour)}><Swatch colour={colour} /></button>)}
  </span></div>;
}

export function EventProfileField({ value, onChange, profiles, disabled = false }: { value: string; onChange: (value: string) => void; profiles: readonly string[]; disabled?: boolean }) {
  const id = useId();
  return <><label htmlFor={id}>Profile <span className="t3">Optional</span></label><input id={id} className="field" list={`${id}-options`} value={value} onChange={(e) => onChange(e.target.value)} maxLength={80} placeholder="Choose or add a profile" disabled={disabled} /><datalist id={`${id}-options`}>{[...new Set(["Personal", "Work", "Study", ...profiles])].filter(Boolean).map((profile) => <option key={profile} value={profile} />)}</datalist></>;
}
