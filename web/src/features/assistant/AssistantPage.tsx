import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays, dateKey } from "../../core/planner/dates";
import { expandEvents } from "../../core/planner/occurrences";
import { usePlannerAccountId } from "../../state/account";
import { changeChat, useChats, type Chat, type ChatAnswer, type ChatMessage } from "../../state/assistantChats";
import { useConnection } from "../../state/assistantModel";
import { dayPlanKey, load, parse } from "../../state/dayPlanStorage";
import { plannerView } from "./modelTools";
import { shouldAskModel, startTurn, type TextAnswer } from "./modelTurn";
import { useDayPlan } from "../../state/dayPlan";
import { usePrefs } from "../../state/prefs";
import { useStore } from "../../state/store";
import { threadOf, writeTarget, type ThreadMessage } from "../../state/assistantThread";
import type { Command } from "./commands";
import { answerFocus, answerProgress, UNKNOWN_ANSWER } from "./answers";
import { Composer } from "./Composer";
import { AssistantDayPanel } from "./DayPanel";
import type { Plan } from "./ProposalCard";
import { readIntent } from "./intent";
import { Message, Starters } from "./Message";
import { proposeAdd, proposePlan } from "./proposal";

export function AssistantPage() {
  const account = usePlannerAccountId();
  const { chats, saved, ready } = useChats(account);
  const { ledger, week } = useDayPlan();
  if (!ready || !ledger) return null;
  return <Conversation key={account ?? "device"} {...{ account, chats, saved, ledger, week }} />;
}

interface Props {
  account: string | null;
  chats: Chat[];
  saved: boolean;
  ledger: NonNullable<ReturnType<typeof useDayPlan>["ledger"]>;
  week: ReturnType<typeof useDayPlan>["week"];
}

function Conversation({ account, chats, saved, ledger, week }: Props) {
  const store = useStore();
  const { prefs } = usePrefs();
  const messages = useMemo(() => threadOf(chats), [chats]);
  const [limit, setLimit] = useState(50);
  const visible = messages.slice(-limit);
  const [active, setActive] = useState<{ message: string; plan: Plan }>();
  const connection = useConnection();
  const connected = !!connection?.connected;
  const cancel = useRef<(() => void) | null>(null);
  const [stream, setStream] = useState<{ id: string; answer: TextAnswer; writing: boolean }>();
  const writing = stream?.writing;
  const announcement = !stream || writing ? "" : stream.answer.error
    ?? (stream.answer.end === "done" ? "Answer complete." : "Answer stopped.");
  useLayoutEffect(() => () => cancel.current?.(), []);
  const seen = useRef<string | undefined>(undefined);
  const streamId = stream?.id;
  useLayoutEffect(() => {
    if (!streamId) return;
    if (messages.some(m => m.id === streamId)) seen.current = streamId;
    else if (seen.current === streamId) cancel.current?.();
  }, [messages, streamId]);

  const last = messages.at(-1);
  const latest = messages.findLast(m => m.answer?.kind === "proposal"
    || (m.answer?.kind === "text" && m.answer.proposal));
  const answerPlan = latest?.answer;
  const stored: Plan | undefined = answerPlan?.kind === "proposal" ? answerPlan
    : answerPlan?.kind === "text" && answerPlan.proposal ? { kind: "proposal", ...answerPlan.proposal } : undefined;
  const current = latest?.day !== ledger.day ? undefined
    : active?.message === latest.id && (active.plan.state !== "open" || stored?.state === "open") ? active
    : stored?.state === "open" ? { message: latest.id, plan: stored } : undefined;
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);

  function edit(plan: Plan) {
    if (!current || !latest) return;
    setActive({ ...current, plan });
    const answer = plan.state === "saved" && store.getState().persistence.status !== "ok"
      ? { ...plan, state: "discarded" as const } : plan;
    void changeChat(account, latest.chatId, c => c && ({ ...c,
      messages: c.messages.map(m => m.id !== current.message ? m : { ...m,
        answer: m.answer?.kind === "text" ? { ...m.answer, proposal: answer } : answer }),
    }));
  }

  const previousHeight = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    if (previousHeight.current !== null) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      previousHeight.current = null;
      return;
    }
    const asks = el.querySelectorAll<HTMLElement>(".ap-ask");
    el.scrollTop = asks[asks.length - 1]?.offsetTop ?? el.scrollHeight;
  }, [last?.id, limit]);

  function showEarlier() {
    previousHeight.current = thread.current!.scrollHeight;
    setLimit(n => n + 50);
  }

  function command(name: Command) {
    send(UNKNOWN_ANSWER.prompts[name === "plan" ? 1 : 3]);
  }

  function answer(ask: string, now: Date): ChatAnswer {
    const tomorrow = dateKey(addDays(now, 1));
    const intent = readIntent(ask, now, prefs.weekStart);
    const { tasks, lists, events, calendars } = store.getState();
    const visible = new Set(calendars.filter(c => c.visible).map(c => c.id));
    const shown = events.filter(e => visible.has(e.calendarId));
    switch (intent.kind) {
      case "focus": return { kind: "focus", value: answerFocus(ledger, expandEvents(shown, ledger.day, tomorrow), intent.before, now) };
      case "progress": return { kind: "progress", value: answerProgress(ledger), unplanned: ledger.unplannedDone.length };
      case "review": return { kind: "review", day: ledger.day, ledger, week };
      case "plan": return { kind: "proposal", state: "open",
        value: proposePlan(intent.day, ledger, tasks, expandEvents(shown, intent.day, intent.day), now) };
      case "add": {
        const value = proposeAdd(ask, intent.remind, now, lists, prefs.weekStart);
        return value.rows[0]?.title.trim() ? { kind: "proposal", value, state: "open" } : { kind: "unknown" };
      }
      case "unknown": return intent;
    }
  }

  function send(ask: string, retry?: ThreadMessage) {
    if (cancel.current) return;
    if (document.activeElement !== input.current?.nextElementSibling) input.current?.focus();
    setStream(undefined);
    const now = new Date(store.nowIso());
    const day = dateKey(now);
    const id = retry?.chatId ?? writeTarget(chats, day) ?? crypto.randomUUID();
    const chat = chats.find(c => c.id === id);
    // Keep consecutive questions in order even when the clock has not ticked.
    const next = new Date(last?.day === day ? Math.max(+now, Date.parse(last.at) + 1) : +now);
    const at = retry?.at ?? (dateKey(next) === day ? next : now).toISOString();
    const provider = shouldAskModel(ask, connected) && connection?.provider;
    const initial: TextAnswer = { kind: "text", text: "", steps: [], proposal: null, end: "stopped" };
    const message: ChatMessage = { id: retry?.id ?? crypto.randomUUID(), at, ask, answer: provider ? initial : answer(ask, now) };
    const letters = Array.from(ask.trim());
    const name = letters.length > 34 ? letters.slice(0, 34).join("") + "…" : ask.trim();
    const written = changeChat(account, id, current => {
      if (chat && !current) return undefined;
      return { id, name: current?.name ?? name, createdAt: current?.createdAt ?? at, updatedAt: retry ? now.toISOString() : at,
        messages: retry ? (current?.messages ?? []).map(m => m.id === retry.id ? message : m)
          : [...(current?.messages ?? []), message] };
    }, chat);
    if (!provider) return;
    const history = messages.map(display);
    const earlier = retry ? history.slice(0, history.findIndex(m => m.id === retry.id)) : history;
    const view = plannerView(store.getState(), parse(load(dayPlanKey(account))));
    setStream({ id: message.id, answer: initial, writing: true });
    cancel.current = startTurn(ask, earlier, now, view, provider, (answer, finished) => {
      setStream({ id: message.id, answer, writing: !finished });
      if (!finished) return;
      cancel.current = null;
      if (input.current?.nextElementSibling === document.activeElement) input.current?.focus();
      void written.then(() => changeChat(account, id, c => c && ({ ...c,
        messages: c.messages.map(m => m.id === message.id ? { ...m, answer } : m),
      })));
    });
  }

  // Keep the final text on screen while the chat transaction catches up.
  function display(m: ChatMessage): ChatMessage {
    if (stream?.id !== m.id) return m;
    if (writing || (m.answer?.kind === "text" && m.answer.end === "stopped" && !m.answer.text)) {
      return { ...m, answer: stream.answer };
    }
    return m;
  }

  return (
    <div className="pg assistant">
      <header className="pg-head">
        <h1>Assistant</h1>
      </header>
      <div className="ap-body">
        <AssistantDayPanel ledger={ledger} plan={current?.plan} />
        <div className="ap-chat">
          <div className="ap-thread" role="log" aria-live={stream ? "off" : "polite"} ref={thread}>
            {messages.length > limit && <button className="ghost ap-earlier" onClick={showEarlier}>Show earlier</button>}
            {visible.length ? visible.map((m, i) => (
              <Message key={m.id} message={display(m)} day={visible[i - 1]?.day !== m.day ? m.day : undefined}
                connected={connected} writing={!!writing && stream?.id === m.id} retry={() => send(m.ask, m.day === ledger.day ? m : undefined)}
                active={current?.message === m.id ? { plan: current.plan, edit } : undefined} ledger={ledger} send={send} />
            )) : <Starters send={send} connected={connected} />}
          </div>
          {!saved && <p role="alert" className="red-text">This chat isn’t saved on this device.</p>}
          <div className="sr-only" role="status">{announcement}</div>
          <Composer connected={connected} stop={writing ? () => cancel.current?.() : undefined} command={command} input={input} send={send} />
        </div>
      </div>
    </div>
  );
}
