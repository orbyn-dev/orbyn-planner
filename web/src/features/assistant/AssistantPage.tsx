import { useLayoutEffect, useRef, useState } from "react";
import { addDays, dateKey } from "../../core/planner/dates";
import { expandEvents } from "../../core/planner/occurrences";
import { usePlannerAccountId } from "../../state/account";
import { changeChat, useChats, type Chat, type ChatAnswer, type ChatMessage } from "../../state/assistantChats";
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
  const latestPlan = chat?.messages.findLast(m => m.answer?.kind === "proposal");
  const current = active && latestPlan?.id === active.message ? active : undefined;
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);

  function edit(plan: Plan) {
    if (!current) return;
    setActive({ ...current, plan });
    const answer = plan.state === "saved" && store.getState().persistence.status !== "ok"
      ? { ...plan, state: "discarded" as const } : plan;
    void changeChat(account, id, c => c && ({ ...c,
      messages: c.messages.map(m => m.id === current.message ? { ...m, answer } : m),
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
    setMenu(false);
    setId(next);
    setActive(undefined);
    requestAnimationFrame(() => input.current?.focus());
  }

  async function remove(target: Chat, clear = false) {
    setMenu(false);
    if (target.id === id) pick(clear ? id : crypto.randomUUID());
    let previous: Chat | undefined;
    await changeChat(account, target.id, c => {
      previous = c;
      return clear && c ? { ...c, messages: [] } : undefined;
    }, target);
    const before = previous;
    if (!before) return;
    ui.showToast(clear ? "Chat cleared" : "Chat deleted", () => {
      void changeChat(account, target.id, c => {
        if (!c) return clear ? undefined : before;
        return clear ? { ...c, messages: [...before.messages, ...c.messages] } : c;
      }).then(() => { if (target.id === id) pick(id); });
    });
  }

  function command(name: Command) {
    switch (name) {
      case "new": return pick(crypto.randomUUID());
      case "clear": if (chat?.messages.length) void remove(chat, true); return;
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

  function send(ask: string) {
    input.current?.focus();
    const at = store.nowIso();
    const message: ChatMessage = { id: crypto.randomUUID(), at, ask, answer: answer(ask, new Date(at)) };
    if (message.answer?.kind === "proposal") setActive({ message: message.id, plan: message.answer });
    const letters = Array.from(ask.trim());
    const name = letters.length > 34 ? letters.slice(0, 34).join("") + "…" : ask.trim();
    void changeChat(account, id, current => {
      if (chat && !current) return undefined;
      return { id, name: current?.name ?? name, createdAt: current?.createdAt ?? at, updatedAt: at,
        messages: [...(current?.messages ?? []), message] };
    }, chat);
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
          <div className="ap-thread" role="log" aria-live="polite" ref={thread}>
            {chat?.messages.length ? chat.messages.map(m => (
              <Message key={m.id} message={m} active={current?.message === m.id ? { plan: current.plan, edit } : undefined} ledger={ledger} send={send} />
            )) : <Starters send={send} />}
          </div>
          {!saved && <p role="alert" className="red-text">This chat isn’t saved on this device.</p>}
          <Composer command={command} key={id} input={input} send={send} />
        </div>
      </div>
    </div>
  );
}
