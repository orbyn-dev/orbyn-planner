import { useRef, useState } from "react";
import { useUi } from "../../ui/product/UiProvider";
import { useNow } from "../../state/clock";
import { Portal } from "../../ui/primitives/Portal";
import { useDialog } from "../../ui/primitives/useDialog";
import { Icon } from "../../ui/primitives/Icon";
import { useStore } from "../../state/store";
import { formatDue } from "../../core/planner/dates";
import { LIST_COLOURS, type ListColour, type Project } from "../../core/planner/types";

const COLOUR_NAMES: Record<ListColour, string> = { c1: "Blue", c2: "Green", c3: "Purple", c4: "Orange" };

/** New project, or Edit project when given one: name, colour and the date it should be done by (nf-project-dialog, 360 px). */
export function ProjectDialog({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved?: (p: Project) => void }) {
  const store = useStore();
  const ui = useUi();
  const now = useNow();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, onClose);
  const [name, setName] = useState(project?.name ?? "");
  const [colour, setColour] = useState<ListColour>(project?.colour ?? "c1");
  const [goal, setGoal] = useState(project?.goal ?? "");

  const submit = () => {
    if (!name.trim()) return;
    if (project) {
      store.updateProject(project.id, { name, colour, goal: goal || null });
      onSaved?.({ ...project, name: name.trim(), colour, goal: goal || null });
    } else {
      const created = store.addProject({ name, colour, goal: goal || null });
      ui.showToast(`Added “${created.name}”`);
      onSaved?.(created);
    }
    onClose();
  };

  return (
    <Portal>
      <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={ref} className="authcard nt-dialog np-dialog" role="dialog" aria-modal="true" aria-label={project ? "Edit project" : "New project"} tabIndex={-1}>
          <b className="card-title">{project ? "Edit project" : "New project"}</b>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label htmlFor="pj-name">Name</label>
            <input id="pj-name" className="field" data-autofocus value={name} onChange={(e) => setName(e.target.value)} />
            <span id="pj-colour" className="form-label">Colour</span>
            <div role="radiogroup" aria-labelledby="pj-colour" className="np-swatches">
              {LIST_COLOURS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={colour === c} aria-label={COLOUR_NAMES[c]} className={colour === c ? "np-swatch on" : "np-swatch"} style={{ background: `var(--${c})` }} onClick={() => setColour(c)} />
              ))}
            </div>
            <label htmlFor="pj-goal">Done by</label>
            <div className="np-date">
              <span className={goal ? undefined : "t3"}>{goal ? formatDue(goal, now) : "No date"}</span>
              <Icon name="cal" small />
              <input id="pj-goal" type="date" value={goal} onChange={(e) => setGoal(e.target.value)} />
            </div>
            <div className="dialog-actions">
              <button type="button" className="ghost" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn" disabled={!name.trim()}>{project ? "Save" : "Add project"}</button>
            </div>
          </form>
        </div>
      </div>
    </Portal>
  );
}
