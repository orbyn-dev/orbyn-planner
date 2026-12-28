import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNow } from "../../state/clock";
import { usePrefs } from "../../state/prefs";
import { useUi } from "../../ui/product/UiProvider";
import { Icon } from "../../ui/primitives/Icon";
import { PopoverRow } from "../../ui/primitives/PopoverRow";
import { Portal } from "../../ui/primitives/Portal";
import { WhenBody } from "../../ui/primitives/WhenField";
import { dateKey } from "../../core/planner/dates";
import { formatWhen, type When } from "../../core/planner/whenParser";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";
import { useDialog } from "../../ui/primitives/useDialog";
import { popoverOpen } from "../../ui/primitives/usePopover";
import { usePlannerSelector, useStore } from "../../state/store";
import { StaleOperation } from "../../data/local/persistence";
import { CannotMoveSeries, EventChanged, sameEventVersion, undoableEvents, deleteOccurrence, editOccurrence, type Scope } from "../../core/planner/eventScope";
import { expandEvents, matchesOccurrence, occurrenceKey, sourceDate, sourceEdit, sourceOccurrence, type Occurrence } from "../../core/planner/occurrences";
import type { Repeat } from "../../core/planner/repeat";
import type { ListColour, Person, Response } from "../../core/planner/types";
import { RESPONSE_LABELS, parsePeople } from "./eventForm";
import { CalendarRow } from "./CalendarRow";
import { ReminderRow, RepeatRow } from "../tasks";
import { EventScopeDialog } from "./EventScopeDialog";
import { EventColourPicker, EventProfileField } from "./EventAppearance";

const timePart = (value: string) => (value.length > 10 ? value.slice(11, 16) : "");

function Panel({ occ, changed, onRefresh, ready }: { occ: Occurrence; changed: boolean; onRefresh: () => void; ready: boolean }) {
  const store = useStore();
  const calendars = usePlannerSelector((state) => state.calendars);
  const events = usePlannerSelector((state) => state.events);
  const ui = useUi();
  const ref = useRef<HTMLElement>(null);
  const phone = useMediaQuery(PHONE_QUERY);
  useDialog(ref, ui.closeEvent, phone);

  const event = occ.event;
  const locked = event.readOnly;
  const calendar = calendars.find((c) => c.id === event.calendarId);

  const [title, setTitle] = useState(event.title);
  const [when, setWhen] = useState<When>({
    allDay: occ.allDay,
    startDay: occ.start.slice(0, 10),
    startTime: timePart(occ.start) || "09:00",
    endDay: occ.end.slice(0, 10),
    endTime: timePart(occ.end) || "10:00",
  });
  const { allDay, startDay, startTime, endDay, endTime } = when;
  const now = useNow();
  const { prefs } = usePrefs();
  const [calendarId, setCalendarId] = useState(event.calendarId);
  const [place, setPlace] = useState(event.place);
  const [repeatRule, setRepeatRule] = useState<Repeat | null>(event.repeat?.repeat ?? null);
  const [repeatChanged, setRepeatChanged] = useState(false);
  const [reminder, setReminder] = useState<number | null>(event.reminder);
  const [people, setPeople] = useState<Person[]>(event.people);
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState(event.notes);
  const [profile, setProfile] = useState(event.profile ?? "");
  const [colour, setColour] = useState<ListColour | null>(event.colour ?? null);
  const [ask, setAsk] = useState<null | "save" | "delete">(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Nothing typed yet, so there is no draft to keep: show the event as it is now.
  const draft = JSON.stringify([title, when, calendarId, place, repeatRule, reminder, people, email, notes, profile, colour]);
  const [untouched] = useState(draft);
  const [saving, setSaving] = useState(false);
  const stale = !saving && changed && draft === untouched;
  useLayoutEffect(() => {
    if (!stale) return;
    // A half-typed time in an open picker is not in the draft yet. Wait until the picker is left.
    const show = () => { if (!popoverOpen()) onRefresh(); };
    show();
    document.addEventListener("focusin", show);
    return () => document.removeEventListener("focusin", show);
  }, [stale, onRefresh]);

  const start = allDay ? startDay : `${startDay}T${startTime}`;
  const end = allDay ? endDay : `${endDay}T${endTime}`;
  const invalid = title.trim() === "" || end < start;
  const editable = useMemo(() => calendars.filter((c) => c.kind.type === "local" || c.id === event.calendarId), [calendars, event.calendarId]);

  const save = async (scope: Scope) => {
    if (!ready || saving) return;
    setSaving(true);
    let created: ReturnType<typeof editOccurrence>;
    let savedDate: string;
    let undo: (() => void) | undefined;
    try {
      const source = sourceEdit(occ, start, end, allDay);
      savedDate = source.start.slice(0, 10);
      const done = await undoableEvents(store, (events) => editOccurrence(events, source.occurrence, scope, {
        title: title.trim(),
        allDay,
        start: source.start,
        end: source.end,
        calendarId,
        place: place.trim(),
        notes,
        profile: profile.trim(),
        colour,
        people,
        reminder,
        // Only a changed repeat is sent; the same one must not reset the dates skipped from it.
        repeat: repeatChanged ? repeatRule : undefined,
      }));
      created = done.result;
      // A change that reached a series (this one, this and following, all) can be taken back.
      if (event.repeat) undo = async () => {
        try { if (!await done.undo()) ui.setEventError("This event changed. Open it again before editing it."); }
        catch { ui.setEventError("Couldn’t undo that change."); }
      };
    } catch (e) {
      setAsk(null);
      if (e instanceof EventChanged || e instanceof StaleOperation) setSaveError(new EventChanged().message);
      else setSaveError(e instanceof CannotMoveSeries ? e.message : "Couldn’t save that change.");
      return;
    } finally { setSaving(false); }
    setAsk(null);
    setSaveError(null);
    ui.finishEvent(ui.eventKey, { id: created?.id ?? event.id, date: startDay, sourceDate: savedDate });
    ui.showToast("Event saved", undo);
  };

  const remove = async (scope: Scope) => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      const undo = await deleteOccurrence(store, sourceOccurrence(occ), scope);
      ui.finishEvent(ui.eventKey, null);
      ui.showToast(`“${event.title}” deleted. Kept for 30 days.`, async () => {
        try { if (!await undo()) ui.setEventError(new EventChanged().message); }
        catch { ui.setEventError("Couldn’t undo that change."); }
      }, { focusUndo: true, focusRowOnUndo: occurrenceKey(occ) });
    } catch (error) {
      setAsk(null);
      setSaveError(error instanceof EventChanged || error instanceof StaleOperation ? new EventChanged().message : "Couldn’t delete that event.");
    } finally { setSaving(false); }
  };

  const duplicate = () => {
    if (!ready) return;
    ui.openNewEvents([{ start: occ.start, end: occ.end, allDay: occ.allDay }], { title: event.title, start: occ.start, end: occ.end, allDay: occ.allDay, calendarId: event.calendarId, notes: event.notes, place: event.place, people: event.people, reminder: event.reminder, profile: event.profile ?? "", colour: event.colour ?? null });
  };

  const panel = (
    <aside ref={ref} inert={saving} aria-busy={saving} className="task-panel event-panel" role={phone ? "dialog" : "complementary"} aria-modal={phone ? "true" : undefined} aria-label="Event" tabIndex={-1}>
      <div className="tp-head">
        <span className="sw ev-sw" style={{ background: `var(--${colour ?? calendar?.colour ?? "c1"})` }} aria-hidden="true" />
        <input className="tp-title" aria-label="Title" value={title} data-autofocus disabled={locked} onChange={(e) => setTitle(e.target.value)} />
        <button type="button" className="icon-btn" aria-label="Close" onClick={ui.closeEvent}>
          <Icon name="x" />
        </button>
      </div>
      {locked && <p className="t3">From the subscribed calendar “{calendar?.name}”. It can’t be changed here.</p>}

      <div className="tp-props">
        <PopoverRow label="When" value={formatWhen(when, now, "event")} disabled={locked} wide chevron={false}>
          {({ close }) => <WhenBody kind="event" value={when} today={dateKey(now)} weekStart={prefs.weekStart} onChange={(w) => w && setWhen(w)} onDone={close} />}
        </PopoverRow>
        <CalendarRow calendars={editable} value={calendarId} disabled={locked} chevron={false} onChange={setCalendarId} />
        <EventProfileField value={profile} onChange={setProfile} profiles={events.map((item) => item.profile ?? "")} disabled={locked} />
        <EventColourPicker value={colour} onChange={setColour} disabled={locked} />
        <div className="kv">
          <span>Where</span>
          <b className="ctl"><input className="inp" aria-label="Where" value={place} disabled={locked} onChange={(e) => setPlace(e.target.value)} /></b>
        </div>
        <RepeatRow rule={repeatRule} start={startDay} disabled={locked} chevron={false} onChange={(rule) => { setRepeatRule(rule); setRepeatChanged(true); }} />
        <ReminderRow value={reminder} disabled={locked} chevron={false} onChange={setReminder} />
      </div>

      {!locked || people.length > 0 ? (
        <>
          <div className="bh"><b>People</b><span>{people.length || ""}</span></div>
          <ul>
            {people.map((p) => (
              <li className="kv person-row" key={p.email}>
                <span>{p.email}</span>
                <b className={p.response === "none" ? "t3" : undefined}>
                  <select className="inp" aria-label={`Reply from ${p.email}`} value={p.response} disabled={locked} onChange={(e) => setPeople(people.map((q) => (q === p ? { ...q, response: e.target.value as Response } : q)))}>
                    {(Object.keys(RESPONSE_LABELS) as Response[]).map((r) => (
                      <option key={r} value={r}>{RESPONSE_LABELS[r]}</option>
                    ))}
                  </select>
                  {!locked && (
                    <button type="button" className="icon-btn" aria-label={`Remove ${p.email}`} onClick={() => setPeople(people.filter((q) => q !== p))}>
                      <Icon name="x" small />
                    </button>
                  )}
                </b>
              </li>
            ))}
          </ul>
          {!locked && (
            <form
              className="ep-add"
              onSubmit={(e) => {
                e.preventDefault();
                setPeople(parsePeople(email, people));
                setEmail("");
              }}
            >
              <input className="field" aria-label="Add a person" placeholder="Add by email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </form>
          )}
        </>
      ) : null}

      <div className="bh"><b>Notes</b><span></span></div>
      <textarea className="field notes" aria-label="Notes" rows={4} value={notes} disabled={locked} onChange={(e) => setNotes(e.target.value)} />

      {!ready && <p role="status" className="t3">Loading event data</p>}
      {saveError && <p className="err" role="alert">{saveError}</p>}
      <div className="tp-foot">
        {!locked && <button type="button" className="ghost red del" disabled={!ready} onClick={() => (event.repeat ? setAsk("delete") : remove("all"))}>Delete</button>}
        <button type="button" className="ghost" disabled={!ready} onClick={duplicate}>Duplicate</button>
        {!locked && (
          <button type="button" className="btn" disabled={invalid || !ready} onClick={() => (event.repeat ? setAsk("save") : save("all"))}>
            Save
          </button>
        )}
      </div>

      {ask && <EventScopeDialog saving={saving} mode={ask} event={event} date={occ.date} onCancel={() => setAsk(null)} onChoose={(scope) => (ask === "save" ? save(scope) : remove(scope))} />}
    </aside>
  );
  return phone ? <Portal>{panel}</Portal> : panel;
}

/** An Undo can finish after the originating panel or calendar has unmounted. */
export function EventErrorBanner() {
  const { eventError, setEventError } = useUi();
  if (!eventError) return null;
  return (
    <div className="banner err" role="alert">
      <Icon name="alert" small />
      <span>{eventError}</span>
      <span className="end">
        <button type="button" className="ghost sm" onClick={() => setEventError(null)}>Dismiss</button>
      </span>
    </div>
  );
}

export function EventPanel() {
  const events = usePlannerSelector((state) => state.events);
  const ready = usePlannerSelector((state) => state.ready);
  const { eventKey, finishEvent } = useUi();
  const occ = useMemo(() => {
    if (!eventKey) return null;
    const event = events.find((e) => e.id === eventKey.id && e.deletedAt === null);
    return event ? (expandEvents([event], eventKey.date, eventKey.date).find((o) => matchesOccurrence(o, eventKey)) ?? null) : null;
  }, [events, eventKey]);
  // Date-only callers resolve once, before a second click or a refresh can pick another occurrence.
  useLayoutEffect(() => {
    if (eventKey && !eventKey.sourceDate && occ) finishEvent(eventKey, { ...eventKey, sourceDate: sourceDate(occ) });
  }, [eventKey, occ, finishEvent]);
  // A refresh must not replace a draft or the version it was based on. An untouched panel asks for it.
  const [opened, setOpened] = useState({ eventKey, occ, version: 0 });
  if (eventKey !== opened.eventKey || (!opened.occ && occ)) {
    setOpened({ eventKey, occ, version: opened.version + 1 });
  }
  const refresh = useCallback(() => {
    if (!occ) finishEvent(eventKey, null);
    else setOpened(({ version }) => ({ eventKey, occ, version: version + 1 }));
  }, [eventKey, occ, finishEvent]);
  return opened.occ ? <Panel key={opened.version} occ={opened.occ} changed={!occ || !sameEventVersion(occ.event, opened.occ.event)} onRefresh={refresh} ready={ready} /> : null;
}
