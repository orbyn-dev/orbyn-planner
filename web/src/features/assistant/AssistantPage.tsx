import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays, dateKey, formatTime } from "../../core/planner/dates";
import { expandEvents } from "../../core/planner/occurrences";
import { type AssistantProfile, changeNote, readAssistantProfile, useAssistantProfile } from "../../state/assistantProfile";
import { useAssistantIdentity, type AssistantIdentity } from "../../state/assistantIdentity";
import { Face } from "../../ui/product/Face";
import { useEngineering } from "../../state/engineeringLink";
import { FirstOpen } from "./FirstOpen";
import { Profile } from "./Profile";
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
import { CONVERSATION_GAP, conversationsOf, firstText, type Conversation as Group } from "../../state/conversations";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";
import { Icon } from "../../ui/primitives/Icon";
import { BroughtIn } from "./BroughtIn";
import { FindPanel, UseInChat } from "./FindPanel";
import { Composer } from "./Composer";
import { AssistantDayPanel } from "./DayPanel";
import type { Plan, Saved } from "./ProposalCard";
import { readIntent } from "./intent";
import { readNote } from "./notes";
import { Message, Starters } from "./Message";
import { applyProposal, type Applied } from "./applyProposal";
import { decide, refusal } from "./rules";
import { proposeAdd, proposePlan } from "./proposal";

export function AssistantPage() {
  const account = usePlannerAccountId();
  const { chats, saved, ready } = useChats(account);
  const { ledger, week } = useDayPlan();
  const identity = useAssistantIdentity();
  const [started, setStarted] = useState(false);
  const { profile } = useAssistantProfile();
  if (!profile) return <FirstOpen key={account} start={() => setStarted(true)} />;
  if (!ready || !ledger) return null;
  return <Conversation key={account ?? "device"} {...{ started, identity, profile, account, chats, saved, ledger, week }} />;
}

interface Props {
  started: boolean;
  identity: AssistantIdentity;
  profile: AssistantProfile;
  account: string | null;
  chats: Chat[];
  saved: boolean;
  ledger: NonNullable<ReturnType<typeof useDayPlan>["ledger"]>;
  week: ReturnType<typeof useDayPlan>["week"];
}

function Conversation({ started, identity, profile, account, chats, saved, ledger, week }: Props) {
  const store = useStore();
  const { prefs } = usePrefs();
  const messages = useMemo(() => threadOf(chats), [chats]);
  const [anchor, setAnchor] = useState(messages.at(-50)?.id ?? messages[0]?.id);
  const list = useMemo(() => conversationsOf(messages), [messages]);
  const app = useEngineering();
  const [panel, setPanel] = useState<"find" | "profile" | "day" | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  function toggle(next: NonNullable<typeof panel>, button: HTMLButtonElement) {
    opener.current = button;
    setPanel(panel === next ? null : next);
  }
  function close() {
    setPanel(null);
  }
  useLayoutEffect(() => {
    if (!panel && opener.current) {
      opener.current.focus();
      opener.current = null;
    }
  }, [panel]);
  const [match, setMatch] = useState<{ id: string; query: string }>();
  const [held, setHeld] = useState<string[]>([]);
  const selected = list.find(c => c.id === match?.id);
  const start = selected ? messages.indexOf(selected.messages[0]!) : messages.length;
  const offset = Math.max(0, Math.min(messages.findIndex(m => m.id === anchor), start));
  const [active, setActive] = useState<{ message: string; plan: Plan }>();
  const [undoable, setUndoable] = useState<Record<string, Saved | undefined>>({});
  const { connection, check } = useConnection();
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
  const lastQuestion = messages.findLast(m => m.ask)?.id;
  const announced = useRef(new Set(messages.map(m => m.id)));
  const notice = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const atEnd = useRef(false);
  useLayoutEffect(() => {
    const fresh = messages.filter(m => m.from && !announced.current.has(m.id));
    if (fresh.length && notice.current) notice.current.textContent = fresh.map(firstText).join(" ");
    for (const m of fresh) announced.current.add(m.id);
    const el = thread.current;
    if (fresh.length && atEnd.current && !match && el) el.scrollTop = el.scrollHeight;
  }, [messages, match]);
  const latest = messages.findLast(m => m.answer?.kind === "proposal"
    || (m.answer?.kind === "text" && m.answer.proposal));
  const answerPlan = latest?.answer;
  const stored: Plan | undefined = answerPlan?.kind === "proposal" ? answerPlan
    : answerPlan?.kind === "text" && answerPlan.proposal ? { kind: "proposal", ...answerPlan.proposal } : undefined;
  const current = latest?.day !== ledger.day ? undefined
    : active?.message === latest.id && (active.plan.state !== "open" || stored?.state === "open") ? active
    : stored?.state === "open" ? { message: latest.id, plan: stored } : undefined;
  const input = useRef<HTMLTextAreaElement>(null);

  const phone = useMediaQuery(PHONE_QUERY);

  function open(c: Group, query = "") {
    setMatch({ id: c.id, query });
    if (phone) close();
  }

  const attached = list.filter(c => held.includes(c.id));
  const selection = {
    ongoing: last?.day === ledger.day && Date.parse(store.nowIso()) - Date.parse(last.at) < CONVERSATION_GAP
      ? list.at(-1) : undefined,
    held: attached,
    add(c: Group) {
      setHeld([...attached.map(item => item.id), c.id].slice(0, 3));
      if (phone) {
        // The chat is hidden until the panel closes, so the message field takes the focus then.
        opener.current = input.current;
        close();
      } else input.current?.focus();
    },
  };

  function edit(plan: Plan) {
    if (!current || !latest) return;
    setActive({ ...current, plan });
    write(latest, plan);
  }

  function keep(message: ThreadMessage, plan: Plan, applied?: Applied) {
    setUndoable(all => ({ ...all, [message.id]: applied && { applied, automatic: false } }));
    if (current?.message === message.id) setActive({ ...current, plan });
    write(message, plan);
  }

  function write(message: ThreadMessage, plan: Plan) {
    const answer = plan.state === "saved" && store.getState().persistence.status !== "ok"
      ? { ...plan, state: "discarded" as const } : plan;
    void changeChat(account, message.chatId, c => c && ({ ...c,
      messages: c.messages.map(m => m.id !== message.id ? m : { ...m,
        answer: m.answer?.kind === "text" ? { ...m.answer, proposal: answer } : answer }),
    }));
  }

  const endsWithAnswer = useEffectEvent(() => !!last?.from);
  const previousHeight = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el) return;
    if (previousHeight.current !== null) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      previousHeight.current = null;
      return;
    }
    const found = el.querySelector<HTMLElement>(".ap-match");
    if (found) {
      el.scrollTop = found.offsetTop;
      return;
    }
    const asks = el.querySelectorAll<HTMLElement>(".ap-ask");
    el.scrollTop = endsWithAnswer() ? el.scrollHeight : asks[asks.length - 1]?.offsetTop ?? el.scrollHeight;
  }, [lastQuestion, anchor, match]);

  function showEarlier() {
    previousHeight.current = thread.current!.scrollHeight;
    setAnchor(messages[Math.max(0, offset - 50)]?.id);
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

  async function saveNow(plan: Plan) {
    let applied: Applied | undefined;
    try {
      applied = applyProposal(store, plan.value);
      await store.flush?.();
      if (store.getState().persistence.status === "ok" && applied.taskIds.length === plan.value.rows.length) return applied;
    } catch {
      // Keep the proposal open for a manual retry.
    }
    applied?.undo();
  }

  /** The answer from local rules, saved at once when the person's rules allow it. */
  async function settle(id: string, ask: string, now: Date, fresh: boolean): Promise<ChatAnswer> {
    const local = answer(ask, now);
    if (!profile || local.kind !== "proposal") return local;
    const decision = decide(profile, local.value, "typed", now);
    if (decision === "refuse") {
      return { kind: "text", text: refusal(profile, local.value), steps: [], proposal: null, end: "done", changeRule: true };
    }
    if (decision === "apply" && fresh && store.getState().persistence.status === "ok") {
      const applied = await saveNow(local);
      if (applied) {
        const plan: Plan = { ...local, state: "saved" };
        setActive({ message: id, plan });
        setUndoable(all => ({ ...all, [id]: { applied, automatic: true } }));
        return plan;
      }
    }
    return local;
  }

  async function remember(text: string, at: string): Promise<ChatAnswer> {
    const result = await changeNote(account, { id: crypto.randomUUID(), text, at });
    if (result === "long") return { kind: "noteError", text: "Shorten this note to 200 characters or fewer." };
    if (result === "full") return { kind: "noteError", text: "I can remember up to 50 notes. Forget one first." };
    if (!result || result === "forgotten") return { kind: "noteError", text: "I couldn’t save this note on this device." };
    return { kind: "note", id: result.id, text: result.text };
  }

  async function send(ask: string, original?: ThreadMessage, first = false) {
    if (cancel.current || !profile || !ask.trim()) return;
    const now = new Date(store.nowIso());
    const proposal = first ? answer(ask, now) : undefined;
    if (proposal && (proposal.kind !== "proposal" || !proposal.value.rows.length
      || decide(profile, proposal.value, "first", now) === "refuse")) return;
    if (document.activeElement !== input.current?.nextElementSibling) input.current?.focus();
    setStream(undefined);
    const day = dateKey(now);
    const retry = original?.day === day ? original : undefined;
    const note = first ? null : readNote(ask);
    const refs = first || note ? [] : original ? original.refs : selection.held.map(c => c.id);
    if (!original && !first && !note) setHeld([]);
    setMatch(undefined);
    const id = retry?.chatId ?? writeTarget(chats, day) ?? crypto.randomUUID();
    const chat = chats.find(c => c.id === id);
    // Keep consecutive questions in order even when the clock has not ticked.
    const next = new Date(last?.day === day ? Math.max(+now, Date.parse(last.at) + 1) : +now);
    const at = retry?.at ?? (dateKey(next) === day ? next : now).toISOString();
    const asking = !first && !note && (!!refs?.length || shouldAskModel(ask, true));
    const waiting = asking && connection === undefined;
    let provider = asking && connected && connection?.provider;
    const initial: TextAnswer = { kind: "text", text: "", steps: [], proposal: null, end: "stopped" };
    const messageId = retry?.id ?? crypto.randomUUID();
    const withoutModel = () => refs?.length
      ? { ...initial, end: "failed" as const, settings: true, error: "I need a model for that. Connect one in Settings." }
      : settle(messageId, ask, now, !original);
    const message: ChatMessage = { id: messageId, at, ask, ...(refs?.length ? { refs } : {}),
      answer: note ? await remember(note, at) : proposal ?? (provider || waiting ? initial : await withoutModel()) };
    const letters = Array.from(ask.trim());
    const name = letters.length > 34 ? letters.slice(0, 34).join("") + "…" : ask.trim();
    const written = changeChat(account, id, current => {
      if (chat && !current) return undefined;
      return { id, name: current?.messages.some(m => m.ask) ? current.name : name,
        createdAt: current?.createdAt ?? at, updatedAt: retry ? now.toISOString() : at,
        messages: retry ? (current?.messages ?? []).map(m => m.id === retry.id ? message : m)
          : [...(current?.messages ?? []), message] };
    }, chat);
    if (!provider && !waiting) return;
    const history = retry ? messages.slice(0, messages.indexOf(retry)) : messages;
    const earlier = history.map(display);
    const source = original && refs?.length ? conversationsOf(messages.slice(0, messages.indexOf(original))) : list;
    const broughtIn = refs?.length ? source.filter(c => refs.includes(c.id)) : [];
    const keep = (answer: ChatAnswer) => written.then(() => changeChat(account, id, c => c && ({ ...c,
      messages: c.messages.map(m => m.id === message.id ? { ...m, answer } : m),
    })));
    const update = (answer: TextAnswer, finished: boolean) => {
      setStream({ id: message.id, answer, writing: !finished });
      if (!finished) return;
      cancel.current = null;
      if (input.current?.nextElementSibling === document.activeElement) input.current?.focus();
      void keep(answer);
    };
    setStream({ id: message.id, answer: initial, writing: true });
    if (waiting) {
      let stopped = false;
      cancel.current = () => { stopped = true; update(initial, true); };
      const status = await check.current;
      if (stopped) return;
      provider = !!status?.connected && status.provider;
      if (!provider) {
        cancel.current = null;
        await keep(await withoutModel());
        setStream(undefined);
        return;
      }
    }
    if (!provider) return;
    const view = plannerView(store.getState(), parse(load(dayPlanKey(account))));
    const latestProfile = readAssistantProfile(account) ?? { ...profile, notes: [] };
    cancel.current = startTurn(ask, earlier, now, view, latestProfile, provider, update, broughtIn);
  }

  // Keep the final text on screen while the chat transaction catches up.
  function display(m: ThreadMessage): ThreadMessage {
    if (stream?.id !== m.id) return m;
    if (writing || (m.answer?.kind === "text" && m.answer.end === "stopped" && !m.answer.text)) {
      return { ...m, answer: stream.answer };
    }
    return m;
  }

  function renderMessage(m: ThreadMessage, previous?: ThreadMessage, query?: string) {
    const mayPlan = m.answer?.kind === "before" && m.day === ledger.day && !current && profile
      && !Object.values(profile.rules).some(level => level === "say" || level === "me");
    return <Message key={m.id} message={display(m)} day={previous?.day !== m.day ? m.day : undefined}
      tomorrow={mayPlan ? () => send(UNKNOWN_ANSWER.prompts[1], undefined, true) : undefined}
      list={list} open={open} query={query} connected={connected} writing={!!writing && stream?.id === m.id}
      retry={() => send(m.ask, m)} changeRule={button => { opener.current = button; setPanel("profile"); }}
      undoable={undoable[m.id]} keep={(plan, applied) => keep(m, plan, applied)}
      active={current?.message === m.id ? { ...current, edit } : undefined}
      ledger={ledger} send={send} />;
  }

  let count = 0;
  return (
    <div className="pg assistant">
      <div className="sr-only" role="status" aria-live="polite" ref={notice} />
      <div className="ap-body">
        {panel === "find" ? <FindPanel list={list} today={ledger.day} selected={match?.id} selection={selection} open={open} close={close} />
          : panel === "profile" ? <Profile value={identity} connected={connected} close={close} />
          : (!phone || panel === "day") && <AssistantDayPanel app={app} ledger={ledger} plan={current?.plan} close={phone ? close : undefined} />}
        <div className="ap-chat" hidden={phone && !!panel}>
          <header className="ap-who">
            <button className="ghost" aria-label="Find in this chat" aria-expanded={panel === "find"}
              onClick={e => toggle("find", e.currentTarget)}><Icon name="search" /></button>
            <h1 aria-label={identity.name}><button className="ghost" aria-describedby="assistant-status" aria-label={"About " + identity.name} aria-expanded={panel === "profile"}
              onClick={e => toggle("profile", e.currentTarget)}>
              <Face {...identity} /><strong className="ap-name">{identity.name}</strong>
              <small id="assistant-status" className={identity.status === "Needs you" ? "ap-warning" : undefined}>{identity.status}</small>
            </button></h1>
            {phone && <button className="ghost" aria-label="Today and activity"
              onClick={e => toggle("day", e.currentTarget)}><Icon name="list" /></button>}
          </header>
          <div className="ap-thread" role="log" aria-live={stream || last?.from ? "off" : "polite"} ref={thread}
            onScroll={({ currentTarget: el }) => { atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 2; }}>
            {offset > 0 && <button className="ghost ap-earlier" onClick={showEarlier}>Show earlier</button>}
            {/* Every conversation keeps its own box, so opening a match never remounts a card and loses its Undo. */}
            {messages.length ? list.map(c => {
              const from = count;
              count += c.messages.length;
              const shown = c.messages.slice(Math.max(0, offset - from));
              if (!shown.length) return null;
              const matched = c === selected;
              return <div className={"ap-group" + (matched ? " ap-match" : "")} key={c.id}>
                {matched && <div className="ap-line"><span>{formatTime(new Date(c.start))}</span><UseInChat item={c} selection={selection} /></div>}
                {shown.map((m, i) => renderMessage(m, i ? shown[i - 1] : from > offset ? messages[from - 1] : undefined,
                  matched ? match?.query : undefined))}
              </div>;
            }) : <Starters send={send} connected={connected} />}
            {selected && <button className="ghost ap-now" onClick={() => setMatch(undefined)}>
              <Icon name="down" />Back to now
            </button>}
          </div>
          {!saved && <p role="alert" className="red-text">This chat isn’t saved on this device.</p>}
          <div className="sr-only" role="status">{announcement}</div>
          <BroughtIn held={selection.held} today={ledger.day} remove={id => setHeld(ids => ids.filter(i => i !== id))} />
          <Composer autoFocus={started} name={identity.name} list={list} selection={selection} today={ledger.day} connected={connected || connection === undefined} stop={writing ? () => cancel.current?.() : undefined} command={command} input={input} send={send} />
        </div>
      </div>
    </div>
  );
}
