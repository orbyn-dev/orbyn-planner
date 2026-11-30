import { useId, useRef, type KeyboardEvent } from "react";
import { LIST_COLOURS, type ListColour } from "../../core/planner/types";
import { Swatch } from "../../ui/product/Swatch";

const NAMES: Record<ListColour, string> = { c1: "Blue", c2: "Green", c3: "Purple", c4: "Orange" };

export function EventColourPicker({ value, onChange, disabled = false, label = "Event color" }: { value: ListColour | null; onChange: (value: ListColour | null) => void; disabled?: boolean; label?: string }) {
  const choices = [null, ...LIST_COLOURS];
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step || disabled) return;
    event.preventDefault();
    const next = (index + step + choices.length) % choices.length;
    onChange(choices[next] ?? null);
    buttons.current[next]?.focus();
  };
  return <div className="kv event-colour-row"><span>{label}</span><span role="radiogroup" aria-label={label} className="colours">
    <button ref={(button) => { buttons.current[0] = button; }} type="button" role="radio" className="pill" aria-checked={value === null} tabIndex={value === null ? 0 : -1} disabled={disabled} onKeyDown={(event) => move(event, 0)} onClick={() => onChange(null)}>Calendar</button>
    {LIST_COLOURS.map((colour, index) => <button ref={(button) => { buttons.current[index + 1] = button; }} key={colour} type="button" role="radio" className="colour-btn" aria-label={NAMES[colour]} aria-checked={value === colour} tabIndex={value === colour ? 0 : -1} disabled={disabled} onKeyDown={(event) => move(event, index + 1)} onClick={() => onChange(colour)}><Swatch colour={colour} /></button>)}
  </span></div>;
}

export function EventProfileField({ value, onChange, profiles, disabled = false }: { value: string; onChange: (value: string) => void; profiles: readonly string[]; disabled?: boolean }) {
  const id = useId();
  return <><label htmlFor={id}>Profile <span className="t3">Optional</span></label><input id={id} className="field" list={`${id}-options`} value={value} onChange={(e) => onChange(e.target.value)} maxLength={80} placeholder="Choose or add a profile" disabled={disabled} /><datalist id={`${id}-options`}>{[...new Set(["Personal", "Work", "Study", ...profiles])].filter(Boolean).map((profile) => <option key={profile} value={profile} />)}</datalist></>;
}
