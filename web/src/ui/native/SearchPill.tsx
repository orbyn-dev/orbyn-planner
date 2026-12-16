import { useRef } from "react";
import { Icon } from "../primitives/Icon";

export interface SearchPillProps {
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  /** A keyboard hint shown while the field is empty (⌘K, /). */
  shortcut?: string;
  ariaLabel?: string;
  onClear?(): void;
  disabled?: boolean;
  className?: string;
  id?: string;
  autoFocus?: boolean;
}

/** The 32 px search pill: a hairline, the search glyph, and a clear button that returns focus to the field. */
export function SearchPill({
  value,
  onChange,
  placeholder = "Search…",
  shortcut,
  ariaLabel,
  onClear,
  disabled = false,
  className,
  id,
  autoFocus = false,
}: SearchPillProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const classes = ["native-search-pill", className].filter(Boolean).join(" ");
  const hasValue = value.length > 0;
  const clear = () => {
    onChange("");
    onClear?.();
    inputRef.current?.focus();
  };
  return (
    <div className={classes} data-disabled={disabled ? "true" : undefined}>
      <span className="native-search-icon" aria-hidden="true"><Icon name="search" small /></span>
      <input
        ref={inputRef}
        id={id}
        type="search"
        className="native-search-input"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
      />
      {hasValue ? (
        <button type="button" className="native-search-clear" aria-label="Clear search" disabled={disabled} onClick={clear}>
          <Icon name="x" small />
        </button>
      ) : shortcut ? (
        <kbd className="native-search-shortcut" aria-hidden="true">{shortcut}</kbd>
      ) : null}
    </div>
  );
}

