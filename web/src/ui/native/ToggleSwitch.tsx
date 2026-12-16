import { useId } from "react";

export interface ToggleSwitchProps {
  checked: boolean;
  onChange(checked: boolean): void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/** A labelled on/off switch: a native button with role="switch", a 30 × 18 track and a 120 ms spring thumb. */
export function ToggleSwitch({ checked, onChange, label, description, disabled = false, id, className }: ToggleSwitchProps) {
  const generatedId = useId();
  const switchId = id ?? generatedId;
  const labelId = `${switchId}-label`;
  const descId = description ? `${switchId}-desc` : undefined;
  const classes = ["native-toggle-row", className].filter(Boolean).join(" ");
  return (
    <div className={classes} data-disabled={disabled ? "true" : undefined}>
      <div className="native-toggle-copy">
        <label id={labelId} htmlFor={switchId} className="native-toggle-label">{label}</label>
        {description ? <span id={descId} className="native-toggle-description">{description}</span> : null}
      </div>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descId}
        disabled={disabled}
        className="native-toggle-track"
        data-checked={checked ? "true" : "false"}
        onClick={() => { if (!disabled) onChange(!checked); }}
      >
        <span className="native-toggle-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

