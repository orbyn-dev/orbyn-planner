import { useLayoutEffect, useRef, useState } from "react";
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
import { Icon } from "../../ui/primitives/Icon";
import { useUi } from "../../ui/product/UiProvider";
import { ChatsMenu } from "./ChatsMenu";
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
  const recent = chats.find(c => dateKey(new Date(c.updatedAt)) === ledger.day);
  return <Conversation key={account ?? "device"} {...{ account, chats, saved, ledger, week, recent }} />;
}

interface Props {
  account: string | null;
  chats: Chat[];
  saved: boolean;
  recent?: Chat;
  ledger: NonNullable<ReturnType<typeof useDayPlan>["ledger"]>;
  week: ReturnType<typeof useDayPlan>["week"];
}

function Conversation({ account, chats, saved, ledger, week, recent }: Props) {
  const store = useStore();
  const ui = useUi();
  const [menu, setMenu] = useState(false);
  const { prefs } = usePrefs();
  const [id, setId] = useState(() => recent?.id ?? crypto.randomUUID());
  const chat = chats.find(c => c.id === id);
  const [active, setActive] = useState<{ message: string; plan: Plan }>();
  const connection = useConnection();
  const connected = !!connection?.connected;
  const cancel = useRef<(() => void) | null>(null);
  // Exclude cleared messages immediately, including while the storage notification is pending.
  const cleared = useRef(new Set<string>());
  const [stream, setStream] = useState<{ id: string; answer: TextAnswer; writing: boolean }>();
  const writing = stream?.writing;
  const announcement = !stream || writing ? "" : stream.answer.error
    ?? (stream.answer.end === "done" ? "Answer complete." : "Answer stopped.");
  useLayoutEffect(() => () => cancel.current?.(), []);
  const latestPlan = chat?.messages.findLast(m => m.answer?.kind === "proposal"
    || (m.answer?.kind === "text" && m.answer.proposal));
  const current = active && latestPlan?.id === active.message ? active : undefined;
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);

  function edit(plan: Plan) {
    if (!current) return;
    setActive({ ...current, plan });
    const answer = plan.state === "saved" && store.getState().persistence.status !== "ok"
      ? { ...plan, state: "discarded" as const } : plan;
    void changeChat(account, id, c => c && ({ ...c,
      messages: c.messages.map(m => m.id !== current.message ? m : { ...m,
        answer: m.answer?.kind === "text" ? { ...m.answer, proposal: answer } : answer }),
    }), chat);
  }

  const last = chat?.messages.at(-1)?.id;
  useLayoutEffect(() => {
    const el = thread.current;
    const asks = el?.querySelectorAll<HTMLElement>(".ap-ask");
    const latest = asks?.[asks.length - 1];
    if (el) el.scrollTop = latest?.offsetTop ?? el.scrollHeight;
  }, [id, last]);

  function pick(next: string) {
    cancel.current?.();
    setStream(undefined);
    setMenu(false);
    setId(next);
    setActive(undefined);
    requestAnimationFrame(() => input.current?.focus());
  }

  async function remove(target: Chat | undefined, clear = false) {
    setMenu(false);
    const targetId = target?.id ?? id;
    if (targetId === id) {
      if (clear) {
        target?.messages.forEach(m => cleared.current.add(m.id));
        if (stream) cleared.current.add(stream.id);
      }
      pick(clear ? id : crypto.randomUUID());
    }
    let previous: Chat | undefined;
    await changeChat(account, targetId, c => {
      previous = c;
      return clear && c ? { ...c, messages: [] } : undefined;
    }, target);
    const before = previous;
    if (!before) return;
    ui.showToast(clear ? "Chat cleared" : "Chat deleted", () => {
      if (clear) before.messages.forEach(m => cleared.current.delete(m.id));
      void changeChat(account, targetId, c => {
        if (!c) return clear ? undefined : before;
        return clear ? { ...c, messages: [...before.messages, ...c.messages] } : c;
      }).then(() => { if (targetId === id) pick(id); });
    });
  }

  function command(name: Command) {
    switch (name) {
      case "new": return pick(crypto.randomUUID());
      case "clear": {
        if (chat?.messages.length || stream) void remove(chat, true);
        return;
      }
      case "chats": return setMenu(true);
      case "plan": return send(UNKNOWN_ANSWER.prompts[1]);
      case "review": return send(UNKNOWN_ANSWER.prompts[3]);
    }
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

  function send(ask: string, retry?: ChatMessage) {
    if (cancel.current || (retry && cleared.current.has(retry.id))) return;
    if (document.activeElement !== input.current?.nextElementSibling) input.current?.focus();
    setStream(undefined);
    const at = store.nowIso();
    const now = new Date(at);
    const provider = shouldAskModel(ask, connected) && connection?.provider;
    const initial: TextAnswer = { kind: "text", text: "", steps: [], proposal: null, end: "stopped" };
    const message: ChatMessage = { id: retry?.id ?? crypto.randomUUID(), at, ask, answer: provider ? initial : answer(ask, now) };
    if (message.answer?.kind === "proposal") setActive({ message: message.id, plan: message.answer });
    const letters = Array.from(ask.trim());
    const name = letters.length > 34 ? letters.slice(0, 34).join("") + "…" : ask.trim();
    const written = changeChat(account, id, current => {
      if (chat && !current) return undefined;
      return { id, name: current?.name ?? name, createdAt: current?.createdAt ?? at, updatedAt: at,
        messages: retry ? (current?.messages ?? []).map(m => m.id === retry.id ? message : m)
          : [...(current?.messages ?? []), message] };
    }, chat);
    if (!provider) return;
    const history = (chat?.messages ?? []).filter(m => !cleared.current.has(m.id)).map(display);
    const earlier = retry ? history.slice(0, history.findIndex(m => m.id === retry.id)) : history;
    const view = plannerView(store.getState(), parse(load(dayPlanKey(account))));
    setStream({ id: message.id, answer: initial, writing: true });
    cancel.current = startTurn(ask, earlier, now, view, provider, (answer, finished) => {
      setStream({ id: message.id, answer, writing: !finished });
      if (!finished) return;
      cancel.current = null;
      if (answer.proposal) setActive({ message: message.id, plan: { kind: "proposal", ...answer.proposal } });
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
        <small>{chat?.name}</small>
        <button className="ghost" aria-label="Chats" aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="chat" /><span>Chats</span></button>
        <button className="ghost" aria-label="New chat" onClick={() => command("new")}><Icon name="plus" /><span>New chat</span></button>
      </header>
      <div className="ap-body">
        {menu && <ChatsMenu {...{ account, chats, id, pick, remove }} today={ledger.day} close={() => setMenu(false)} />}
        <AssistantDayPanel ledger={ledger} plan={current?.plan} />
        <div className="ap-chat">
          <div className="ap-thread" role="log" aria-live={stream ? "off" : "polite"} ref={thread}>
            {chat?.messages.length ? chat.messages.map(m => (
              <Message key={m.id} message={display(m)}
                connected={connected} writing={!!writing && stream?.id === m.id} retry={() => send(m.ask, m)}
                active={current?.message === m.id ? { plan: current.plan, edit } : undefined} ledger={ledger} send={send} />
            )) : <Starters send={send} connected={connected} />}
          </div>
          {!saved && <p role="alert" className="red-text">This chat isn’t saved on this device.</p>}
          <div className="sr-only" role="status">{announcement}</div>
          <Composer connected={connected} stop={writing ? () => cancel.current?.() : undefined} command={command} key={id} input={input} send={send} />
        </div>
      </div>
    </div>
  );
}
