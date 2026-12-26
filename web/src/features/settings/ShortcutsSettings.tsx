import { Fragment, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { SHORTCUT_ACTIONS, SHORTCUT_GROUPS, type ShortcutId } from "../../core/shortcuts/actions";
import { bindingOf, checkShortcut, formatBinding } from "../../core/shortcuts/binding";
import { getShortcuts, resetShortcuts, setRecordingShortcut, setShortcut, useShortcuts } from "../../state/shortcuts";

type Action = (typeof SHORTCUT_ACTIONS)[number];
type Edit =
  | { id: ShortcutId; kind: "recording" }
  | { id: ShortcutId; kind: "used" | "error"; binding: string; message: string };

export function ShortcutsSettings() {
  const shortcuts = useShortcuts();
  const [edit, setEdit] = useState<Edit | null>(null);
  const changed = SHORTCUT_ACTIONS.some((action) => shortcuts[action.id] !== action.binding);

  return (
    <>
      <div className="shortcut-intro">
        Click a shortcut to change it.
        <button type="button" disabled={!changed} onClick={() => { setEdit(null); resetShortcuts(); }}>Reset all</button>
      </div>
      {SHORTCUT_GROUPS.map((group) => (
        <Fragment key={group.id}>
          <h3 className="bh shortcut-heading">{group.label}</h3>
          <div className="card">
            {SHORTCUT_ACTIONS.filter((action) => action.group === group.id).map((action) => (
              <ShortcutRow key={action.id} action={action} binding={shortcuts[action.id]}
                edit={edit?.id === action.id ? edit : null} setEdit={setEdit} />
            ))}
          </div>
        </Fragment>
      ))}
    </>
  );
}

interface RowProps {
  action: Action;
  binding: string | null;
  edit: Edit | null;
  setEdit: (edit: Edit | null) => void;
}

function ShortcutRow({ action, binding, edit, setEdit }: RowProps) {
  const { id, label } = action;
  const button = useRef<HTMLButtonElement>(null);
  const recording = edit?.kind === "recording";
  const notice = edit && edit.kind !== "recording" ? edit : null;
  const current = binding ? formatBinding(binding) : "Add";

  function finish() {
    setEdit(null);
    button.current?.focus();
  }

  function save(value: string | null) {
    setShortcut(id, value);
    finish();
  }

  function propose(value: string) {
    button.current?.focus();
    const check = checkShortcut(id, value, getShortcuts());
    if (check.kind === "ok") return save(value);
    const keys = formatBinding(value);
    if (check.kind === "used") {
      const owner = SHORTCUT_ACTIONS.find((a) => a.id === check.by)!;
      setEdit({ id, kind: "used", binding: value, message: `${owner.label} already uses ${keys}.` });
    } else {
      const message = check.kind === "reserved"
        ? `macOS uses ${keys} to ${check.use}. Choose another shortcut.`
        : "Include ⌘ in the shortcut.";
      setEdit({ id, kind: "error", binding: value, message });
    }
  }

  const capture = useEffectEvent((event: KeyboardEvent) => {
    const escape = event.key === "Escape";
    if (!escape && !recording) return;
    // Keep the row's other buttons reachable from the keyboard.
    const activate = event.target instanceof HTMLButtonElement && event.target !== button.current
      && (event.key === "Enter" || event.key === " ");
    if (!event.metaKey && (event.key === "Tab" || activate)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (escape) return finish();
    if (event.repeat || event.isComposing) return;
    const value = bindingOf(event);
    if (value) propose(value);
  });

  useLayoutEffect(() => {
    if (!edit) return;
    const blur = () => setEdit(null);
    if (recording) setRecordingShortcut(true);
    window.addEventListener("keydown", capture, true);
    window.addEventListener("blur", blur);
    return () => {
      setRecordingShortcut(false);
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("blur", blur);
    };
  }, [edit, recording, setEdit]);

  return (
    <div className="kv shortcut-row" onBlur={(event) => {
      if (edit && !event.currentTarget.contains(event.relatedTarget)) setEdit(null);
    }}>
      <div className="shortcut-line">
        <span>{label}</span>
        <div className="shortcut-controls" onMouseDown={(event) => event.preventDefault()}>
          {recording && <>
            <button type="button" onClick={() => save(null)}>Remove</button>
            <button type="button" onClick={finish}>Cancel</button>
          </>}
          {!edit && binding !== action.binding && (
            <button type="button" onClick={() => propose(action.binding)}>Reset</button>
          )}
          <button type="button" ref={button} className="shortcut-key"
            data-recording={recording} data-empty={!binding && !edit}
            aria-label={`${label}, ${current}${recording ? ", Press keys…" : ""}`}
            onClick={(event) => {
              event.currentTarget.focus();
              setEdit({ id, kind: "recording" });
            }}>
            {recording ? "Press keys…" : notice ? formatBinding(notice.binding) : current}
          </button>
        </div>
      </div>
      <div role="status" className={notice ? "shortcut-message" : "sr-only"}>{recording ? "Press keys…" : notice?.message}</div>
      {notice && (
        <div className="shortcut-controls shortcut-notice" onMouseDown={(event) => event.preventDefault()}>
          <button type="button" onClick={finish}>{notice.kind === "used" ? "Cancel" : "OK"}</button>
          {notice.kind === "used" && (
            <button type="button" className="btn" onClick={() => save(notice.binding)}>Use here instead</button>
          )}
        </div>
      )}
    </div>
  );
}
