import { useEffect, useRef, useState } from "react";
import type { Project } from "../../core/planner/types";
import { MAX_FOLLOWED } from "../../state/followedChoice";
import { Portal } from "../../ui/primitives/Portal";
import { useDialog } from "../../ui/primitives/useDialog";
import { goalDetail } from "./followed";

type Props = {
  projects: Project[];
  selected: string[];
  now: Date;
  onSave: (ids: string[]) => void;
  onClose: () => void;
};

/** "Projects in focus": tick up to three active projects to follow on Today (tf-choose, tf-choose-full). */
export function ChooseProjects({ projects, selected, now, onSave, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, onClose);
  const [picked, setPicked] = useState(() => [...new Set(selected)]);
  // Set once, so that no row moves under the pointer while ticking.
  const [order] = useState(() => [...new Set([...selected, ...projects.map((p) => p.id)])]);

  const active = new Map(projects.filter((p) => !p.archived).map((p) => [p.id, p]));
  const rows = [...new Set([...order, ...active.keys()])].flatMap((id) => active.get(id) ?? []);
  const shown = (ids: string[]) => ids.filter((id) => active.has(id)).slice(0, MAX_FOLLOWED);
  const chosen = shown(picked);
  const full = chosen.length >= MAX_FOLLOWED;

  // A focused row that goes away (archived elsewhere) drops focus on the body, where Escape no longer reaches the dialog.
  const rowIds = JSON.stringify(rows.map((p) => p.id));
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [rowIds]);

  const tick = (id: string, on: boolean) =>
    setPicked((before) => {
      const kept = shown(before).filter((other) => other !== id);
      if (!on) return kept;
      return kept.length < MAX_FOLLOWED ? [...kept, id] : before;
    });

  return (
    <Portal>
      <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={ref} className="authcard cp-dialog" role="dialog" aria-modal="true" aria-label="Projects in focus" tabIndex={-1}>
          <div className="cp-head">
            <h2 className="cp-h">Projects in focus</h2>
            <span className="cp-count" aria-live="polite">{chosen.length} of {MAX_FOLLOWED}</span>
          </div>
          <p className="cp-lead">Choose up to {MAX_FOLLOWED}</p>
          <div className="cp-opts">
            {rows.map((project) => {
              const on = chosen.includes(project.id);
              const off = full && !on;
              return (
                <label key={project.id} className={off ? "cp-opt cp-off" : "cp-opt"}>
                  <input type="checkbox" className="check" checked={on} aria-label={project.name} aria-describedby={`cp-goal-${project.id}`} aria-disabled={off || undefined} onChange={(e) => tick(project.id, e.target.checked)} />
                  <span className="sw" style={{ background: `var(--${project.colour})` }} aria-hidden="true" />
                  <span className="cp-name" title={project.name}>{project.name}</span>
                  <span className="cp-goal" id={`cp-goal-${project.id}`}>{goalDetail(project.goal, now)}</span>
                </label>
              );
            })}
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="button" className="btn" onClick={() => onSave(chosen)}>Save</button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
