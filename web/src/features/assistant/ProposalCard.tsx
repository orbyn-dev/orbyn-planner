import { useState } from "react";
import { dateOf, dueDayKey, formatDue, MONTHS, WEEKDAYS } from "../../core/planner/dates";
import { addWall } from "../../core/planner/wall";
import type { ChatAnswer } from "../../state/assistantChats";
import { usePrefs } from "../../state/prefs";
import { permissionState } from "../../state/reminders";
import { useRouter } from "../../state/router";
import { setSettingsTarget } from "../../state/settingsTarget";
import { usePlannerSelector, useStore } from "../../state/store";
import { Icon } from "../../ui/primitives/Icon";
import { TASK_REMINDERS } from "../tasks";
import { highlight } from "./FindPanel";
import { applyProposal, type Applied } from "./applyProposal";
import type { ProposalRow } from "./proposal";

export type Plan = Extract<ChatAnswer, { kind: "proposal" }>;
export type Edit = (next: Plan) => void;
/** What a card changed during this visit, so it can undo it. */
export interface Saved { applied: Applied; automatic: boolean }
export type Keep = (next: Plan, applied?: Applied) => void;

export function reminderTime(row: ProposalRow) {
  return row.reminder !== null && row.due?.includes("T") ? addWall(row.due, 0, -row.reminder).slice(11) : "";
}

export function ProposalCard({ plan, edit, query, undoable, keep }: {
  query?: string; plan: Plan; edit?: Edit; undoable?: Saved; keep: Keep;
}) {
  const { value, state } = plan;
  const { rows, day, skippedRepeating } = value;
  const store = useStore();
  const persistence = usePlannerSelector(s => s.persistence);
  const projects = usePlannerSelector(s => s.projects);
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const applied = undoable?.applied;
  const [kept, setKept] = useState(0);
  const date = dateOf(day);
  const open = edit && state === "open";
  const saved = state === "saved" && persistence.status === "ok";
  const reminders = rows.filter(row => row.reminder !== null).length;
  const single = rows[0]?.create;
  const automatic = undoable?.automatic && saved;
  const replace = (next: ProposalRow[]) => edit?.({ ...plan, value: { ...value, rows: next } });
  function apply() {
    if (!open || applied) return;
    const result = applyProposal(store, value);
    const keptRows = rows.filter(r => r.taskId === null || result.taskIds.includes(r.taskId));
    keep({ ...plan, value: { ...value, rows: keptRows }, state: result.taskIds.length ? "saved" : "discarded" }, result);
  }
  function undo() {
    if (!applied) return;
    setKept(applied.undo().kept);
    keep({ ...plan, state: "discarded" });
  }
  return (
    <section className="ap-card">
      <div className="ap-line">
        <b>{single ? highlight(rows[0]?.title ?? "", query) : `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`}</b>
        <small>{saved ? "Saved" : "Not saved"}</small>
      </div>
      {rows.map(row => {
        const time = row.due?.slice(11) ?? "";
        const when = single && row.due ? formatDue(dueDayKey(row.due), new Date(store.nowIso())) : "";
        const update = (patch: Partial<ProposalRow>) => replace(rows.map(r => r.id === row.id ? { ...r, ...patch } : r));
        return (
          <div className="ap-line ap-plan" key={row.id}>
            {open && when && <small>{when}</small>}
            {open ? <input type="time" aria-label={`Time for ${row.title}`} value={time} onChange={e => {
              const next = e.target.value;
              update({ due: next ? day + "T" + next : day, reminder: next ? row.reminder ?? 0 : null });
            }} /> : <small>{when && time ? `${when}, ${time}` : when || time || "Any"}</small>}
            <span>{!single && highlight(row.title, query)} <small>{projects.find(p => p.id === row.projectId)?.name}</small></span>
            {!time && <small>Add a time to get a reminder.</small>}
            {open && time ? (
              <label className="ap-reminder">
                <Icon name="bell" small />{reminderTime(row) || "None"}
                <select aria-label={`Reminder for ${row.title}`} value={row.reminder ?? ""}
                  onChange={e => update({ reminder: e.target.value === "" ? null : Number(e.target.value) })}>
                  {TASK_REMINDERS.map(r => <option key={r.label} value={r.value ?? ""}>{r.label}</option>)}
                </select>
              </label>
            ) : <small>{automatic && row.reminder !== null && <Icon name="bell" small />}{reminderTime(row)}</small>}
            {open && <button aria-label={`Remove ${row.title}`} onClick={() => replace(rows.filter(r => r.id !== row.id))}><Icon name="x" small /></button>}
          </div>
        );
      })}
      {skippedRepeating > 0 && <small>{skippedRepeating} repeating {skippedRepeating === 1 ? "task" : "tasks"} left out.</small>}
      {!!applied?.changed && <small role="status">{applied.changed === 1
        ? "1 task changed since. It was left alone."
        : applied.changed + " tasks changed since. They were left alone."}</small>}
      <footer className="ap-line">
        {automatic ? <span>{single ? "Set reminders" : "Move tasks"} · Without asking</span>
          : <small>{rows.length} {rows.length === 1 ? "task" : "tasks"}, {reminders} {reminders === 1 ? "reminder" : "reminders"}{saved && " saved"}</small>}
        {open && <>
          <button className="ghost" onClick={() => edit({ ...plan, state: "discarded" })}>Discard</button>
          <button className="btn" disabled={!rows.length} onClick={apply}>Apply</button>
        </>}
        {applied && applied.taskIds.length > 0 && <button className="ghost" onClick={undo}>Undo</button>}
      </footer>
      {kept > 0 && <p>{kept} {kept === 1 ? "task was" : "tasks were"} kept because of later changes.</p>}
      {persistence.status !== "ok" && (state === "saved" || (open && persistence.status === "failed")) && <p role="alert" className="red-text">
        {persistence.status === "memory" ? "Not saved on this device" : `Couldn’t save on this device. ${persistence.reason}`}
      </p>}
      {edit && applied && applied.taskIds.length > 0 && reminders > 0 && (!prefs.reminders || permissionState() !== "granted") && (
        <div className="ap-line">
          <span className="ap-warning">Reminders are off</span>
          <button className="ghost" onClick={() => { setSettingsTarget("Notifications"); navigate("/settings"); }}>Settings</button>
        </div>
      )}
    </section>
  );
}
