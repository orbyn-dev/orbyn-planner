import { useId, useRef, useState } from "react";
import { useNow } from "../../state/clock";
import { usePrefs } from "../../state/prefs";
import { useUi } from "../../ui/product/UiProvider";
import { Portal } from "../../ui/primitives/Portal";
import { Icon } from "../../ui/primitives/Icon";
import { WhenField } from "../../ui/primitives/WhenField";
import type { When } from "../../core/planner/whenParser";
import { useDialog } from "../../ui/primitives/useDialog";
import { dateKey } from "../../core/planner/dates";
import { usePlannerSelector, useStore } from "../../state/store";
import { addWall } from "../../core/planner/wall";
import { LIST_COLOURS, type ListColour } from "../../core/planner/types";
import { REMINDERS, REPEAT_CHOICES, parsePeople, ruleOf, type RepeatChoice } from "./eventForm";
import { EventColourPicker, EventProfileField } from "./EventAppearance";

const pad = (n: number) => String(n).padStart(2, "0");
const whenOf = (block: { start: string; end: string; allDay?: boolean }): When => ({ allDay: block.allDay ?? false, startDay: block.start.slice(0, 10), startTime: block.start.slice(11, 16) || "09:00", endDay: block.end.slice(0, 10), endTime: block.end.slice(11, 16) || "10:00" });
const timesOf = (when: When) => ({ allDay: when.allDay, start: when.allDay ? when.startDay : `${when.startDay}T${when.startTime}`, end: when.allDay ? when.endDay : `${when.endDay}T${when.endTime}` });

/** The "New event" card: title and when first, then calendar, repeat, reminder and people. */
export function NewEventDialog() {
  const store = useStore();
  const ready = usePlannerSelector((state) => state.ready);
  const calendars = usePlannerSelector((state) => state.calendars);
  const events = usePlannerSelector((state) => state.events);
  const [owner] = useState(store);
  const ui = useUi();
  const now = useNow();
  const ref = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const close = () => { if (!saving) ui.closeNewEvent(); };
  useDialog(ref, close);

  const nextHour = ui.newEventTime ? Number(ui.newEventTime.slice(0, 2)) : Math.min(now.getHours() + 1, 22);
  const template = ui.newEventDraft?.template;
  const draftId = useId();
  const savedIds = useRef(new Map<string, string>());
  const [title, setTitle] = useState(template?.title ?? ui.newEventTitle);
  const firstDay = ui.newEventDate || dateKey(now);
  const initialStart = `${firstDay}T${ui.newEventTime || `${pad(nextHour)}:00`}`;
  const [blocks, setBlocks] = useState(() => (ui.newEventDraft?.blocks ?? [{ start: initialStart, end: addWall(initialStart, 0, 60) }]).map((block, index, all) => ({ id: `${draftId}-${index}`, when: whenOf(block), invalid: false, colour: template?.colour ?? (all.length > 1 ? LIST_COLOURS[index % LIST_COLOURS.length]! : null) as ListColour | null })));
  const [notes, setNotes] = useState(template?.notes ?? "");
  const [profile, setProfile] = useState(template?.profile ?? "");
  const [error, setError] = useState<string | null>(null);
  const { prefs } = usePrefs();
  const writable = calendars.filter((c) => c.kind.type === "local");
  const [calendarId, setCalendarId] = useState(writable.some((c) => c.id === template?.calendarId) ? template!.calendarId! : writable[0]?.id ?? "");
  const currentCalendar = writable.find((c) => c.id === calendarId);
  const [repeat, setRepeat] = useState<RepeatChoice>("never");
  const [reminder, setReminder] = useState<number | null>(template?.reminder ?? null);
  const [people, setPeople] = useState(template?.people?.map((person) => person.email).join(", ") ?? "");

  const ownerChanged = owner !== store;
  const bad = ownerChanged || title.trim() === "" || !writable.some((c) => c.id === calendarId) || profile.trim().length > 80 || blocks.length === 0 || blocks.some(({ when, invalid }) => { if (invalid) return true; const { start, end } = timesOf(when); return when.allDay ? end < start : end <= start; });

  const submit = async () => {
    if (bad || !ready || saving) return;
    setSaving(true);
    try {
      await store.saveEvents((events) => {
        for (const block of blocks) {
          const id = savedIds.current.get(block.id);
          const added = events.addEvent({ title, calendarId, ...timesOf(block.when), notes, profile: profile.trim(), colour: block.colour, place: template?.place ?? "", reminder, people: parsePeople(people), repeat: ruleOf(repeat) ?? null }, id);
          savedIds.current.set(block.id, added.id);
        }
      });
    } catch {
      setSaving(false);
      setError("Couldn’t add the event. Your draft is still here.");
      return;
    }
    const added = blocks.length;
    ui.closeNewEvent();
    ui.showToast(added === 1 ? `Added “${title.trim()}”` : `Added ${added} events`);
  };

  return (
    <Portal>
      <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div ref={ref} className="authcard nt-dialog ne-dialog new-event-dialog" role="dialog" aria-modal="true" aria-label="New event" tabIndex={-1}>
          <b className="card-title">{blocks.length > 1 ? "New events" : "New event"}</b>
          <form
            className="form" inert={saving} aria-busy={saving}
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label htmlFor="ne-title">Title</label>
            <input id="ne-title" className="field" data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} />
            <label htmlFor="ne-notes">Description <span className="t3">Optional</span></label>
            <textarea id="ne-notes" className="field" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <EventProfileField value={profile} onChange={setProfile} profiles={events.map((event) => event.profile ?? "")} />
            {blocks.map((block, index) => <div className="new-event-block" key={block.id}>
              <WhenField label={blocks.length > 1 ? `When ${index + 1}` : "When"} kind="event" value={block.when} now={now} weekStart={prefs.weekStart}
                onInvalid={(invalid) => setBlocks(all => all.map(item => item.id === block.id ? { ...item, invalid } : item))}
                onChange={(when) => when && setBlocks((all) => all.map((item, i) => i === index ? { ...item, when } : item))} />
              <EventColourPicker label={blocks.length > 1 ? `Event ${index + 1} color` : "Event color"} value={block.colour} onChange={(colour) => setBlocks((all) => all.map((item, i) => i === index ? { ...item, colour } : item))} />
              {blocks.length > 1 && <button type="button" className="ghost sm" aria-label={`Remove block ${index + 1}`} onClick={() => setBlocks((all) => all.filter((_, i) => i !== index))}>Remove block</button>}
            </div>)}
            {blocks.length > 1 && <p className="t3 small">The title, description and profile apply to all selected blocks.</p>}
            <label htmlFor="ne-cal">Calendar</label>
            <div className="nt-select">
              <span className="nt-dot" style={{ background: `var(--${currentCalendar?.colour ?? "c1"})` }} aria-hidden="true" />
              <select id="ne-cal" className="field" value={calendarId} onChange={(e) => setCalendarId(e.target.value)}>
                {writable.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <Icon name="down" small />
            </div>
            <div className="nt-rows">
              <div className="kv">
                <label htmlFor="ne-repeat">Repeat</label>
                <b className="ctl">
                  <select id="ne-repeat" className="inp" value={repeat} onChange={(e) => setRepeat(e.target.value as RepeatChoice)}>
                    {REPEAT_CHOICES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                  <Icon name="down" small />
                </b>
              </div>
              <div className="kv">
                <label htmlFor="ne-reminder">Reminder</label>
                <b className="ctl">
                  <select id="ne-reminder" className="inp" value={reminder ?? ""} onChange={(e) => setReminder(e.target.value === "" ? null : Number(e.target.value))}>
                    {REMINDERS.map((r) => (
                      <option key={r.label} value={r.value ?? ""}>{r.label}</option>
                    ))}
                  </select>
                  <Icon name="down" small />
                </b>
              </div>
              <div className="kv">
                <label htmlFor="ne-people">Invite people</label>
                <b className="ctl">
                  <input id="ne-people" className="inp" placeholder="Add by email" value={people} onChange={(e) => setPeople(e.target.value)} />
                </b>
              </div>
            </div>
            {(error || ownerChanged) && <p className="err" role="alert">{ownerChanged ? "The open planner changed. Close this draft and start again in the current planner." : error}</p>}
            <div className="dialog-actions">
              <button type="button" className="ghost" onClick={ui.closeNewEvent}>Cancel</button>
              <button type="submit" className="btn" disabled={bad || !ready || saving}>{blocks.length > 1 ? `Add ${blocks.length} events` : "Add event"}</button>
            </div>
          </form>
        </div>
      </div>
    </Portal>
  );
}
