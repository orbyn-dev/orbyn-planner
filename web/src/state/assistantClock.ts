import { useEffect, useEffectEvent } from "react";
import { addDays, dateKey } from "../core/planner/dates";
import { buildLedger, recordDay, weekOf } from "../core/planner/dayLedger";
import { firstMessages } from "../core/planner/firstMessages";
import { expandEvents } from "../core/planner/occurrences";
import { proposePlan } from "../core/planner/proposePlan";
import type { QuietHours } from "../core/planner/reminderSchedule";
import type { PlannerStore } from "../core/planner/types";
import { isMemoryOnly } from "../lib/browserStorage";
import { usePlannerAccountId } from "./account";
import { changeChat, useChats, type Chat, type ChatAnswer, type ChatMessage } from "./assistantChats";
import { readAssistantProfile } from "./assistantProfile";
import { profileKey, save } from "./assistantProfileStorage";
import { decide } from "./assistantRules";
import { threadOf, writeTarget } from "./assistantThread";
import { useClock } from "./clock";
import { dayPlanKey, load, parse } from "./dayPlanStorage";
import { decode, engineeringKey, load as loadEngineering } from "./engineeringStorage";
import { usePrefs } from "./prefs";
import { useStore } from "./store";

function waitingFor(account: string | null) {
  const app = decode(loadEngineering(engineeringKey(account)));
  const waiting = new Set<string>();
  for (const item of app?.snapshot.items ?? []) {
    const id = app?.links.items[item.key];
    if (id && item.state === "needs_you") waiting.add(id);
  }
  return waiting;
}

/** Only the newest proposal can be applied, so a first message must not replace one that is still open. */
function open(messages: ChatMessage[], day: string) {
  return messages.some(m => {
    const a = m.answer;
    const plan = a?.kind === "proposal" ? a : a?.kind === "text" ? a.proposal : null;
    return plan?.state === "open" && dateKey(new Date(m.at)) === day;
  });
}

function post(account: string | null, chats: Chat[], store: PlannerStore, quiet: QuietHours, now: Date) {
  const profile = readAssistantProfile(account);
  if (!profile || profile.paused || !Number.isFinite(+now)) return;
  const day = dateKey(now);
  const { tasks, events, calendars } = store.getState();
  const records = parse(load(dayPlanKey(account)));
  const record = recordDay(records.find(r => r.day === day) ?? null, tasks, now);
  const ledger = buildLedger(record, tasks, now);
  const visible = new Set(calendars.filter(c => c.visible).map(c => c.id));
  const shown = events.filter(e => visible.has(e.calendarId));
  const waiting = waitingFor(account);
  const occurrences = expandEvents(shown, day, dateKey(addDays(now, 1)));
  const due = firstMessages({ now, profile, quiet, ledger, events: occurrences, waiting });
  if (!due.length) return;
  const thread = threadOf(chats);
  const last = thread.at(-1);
  const target = writeTarget(chats, day);
  // Two tabs may both start the day, so they use the same chat and keep one copy.
  const key = target ?? "day:" + day;
  let time = last?.day === day ? Math.max(+now, Date.parse(last.at) + 1) : +now;
  const ran = Object.fromEntries(Object.entries(profile.ran).filter(([, date]) => date >= day));
  for (const item of due) {
    if (profile.ran[item.id] || thread.some(m => m.id === item.id)) continue;
    let answer: ChatAnswer;
    if (item.kind === "before") {
      const rows = ledger.rows.filter(r => item.taskIds.includes(r.taskId));
      answer = { kind: "before", event: item.event, rows, closed: false };
    } else if (item.kind === "morning") {
      if (open(thread, day)) continue;
      const value = proposePlan(day, ledger, tasks, expandEvents(shown, day, day), now);
      if (!value.rows.length || decide(profile, value, "first", now) === "refuse") continue;
      answer = { kind: "proposal", value, state: "open" };
    } else {
      if (!ledger.planned && !ledger.unplannedDone.length) continue;
      answer = { kind: "review", day, ledger, week: weekOf(records, ledger, now) };
    }

    ran[item.id] = day;
    if (!save(profileKey(account), JSON.stringify({ ...profile, ran }))) return;
    const stamp = new Date(time++);
    const at = (dateKey(stamp) === day ? stamp : now).toISOString();
    const message: ChatMessage = { id: item.id, at, from: "assistant", ask: "", answer };
    void changeChat(account, key, current => {
      if (target && !current) return;
      if (item.kind === "morning" && current && open(current.messages, day)) return current;
      const chat = current ?? { id: key, name: day, createdAt: at, messages: [] };
      return { ...chat, updatedAt: at, messages: [...chat.messages, message] };
    }, undefined, true).catch(() => undefined);
  }
}

export function AssistantClock() {
  const store = useStore();
  const account = usePlannerAccountId();
  const { ready, chats, saved } = useChats(account);
  const clock = useClock();
  const { prefs: { quiet } } = usePrefs();
  const tick = useEffectEvent(() => post(account, chats, store, quiet, clock()));
  useEffect(() => {
    if (!ready || (!saved && !isMemoryOnly())) return;
    tick();
    const timer = setInterval(() => tick(), 60_000);
    const visible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [account, ready, saved]);
  return null;
}
