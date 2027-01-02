import { dateKey } from "../../core/planner/dates";
import type { ChatAnswer, ChatMessage } from "../../state/assistantChats";
import { channel, failure, reply, send, stop, type Provider } from "../../state/assistantModel";
import { planTitles, type Conversation } from "../../state/conversations";
import type { AssistantProfile } from "../../state/assistantProfile";
import { decide, refusal } from "./rules";
import { UNKNOWN_ANSWER } from "./answers";
import { bytes, runTool, type PlannerView } from "./modelTools";

export type TextAnswer = Extract<ChatAnswer, { kind: "text" }>;

export function shouldAskModel(ask: string, connected: boolean) {
  return connected && !/^\s*(?:\/|(?:remind\s+me|add)\b)/i.test(ask)
    && !UNKNOWN_ANSWER.prompts.some(p => p.toLowerCase() === ask.trim().toLowerCase());
}

function shareable(m: ChatMessage) {
  return m.ask && !m.from && m.answer?.kind !== "note" && m.answer?.kind !== "noteError";
}

function excerpt({ day, start, messages }: Conversation) {
  messages = messages.filter(shareable);
  const items: { ask: string; answer?: string; titles?: string[] }[] = [];
  let remaining = 32 * 1024 - bytes(JSON.stringify({ day, start, messages: [], trimmed: true }));
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    const titles = planTitles(m);
    const item = { ask: m.ask, answer: m.answer?.kind === "text" ? m.answer.text : undefined,
      titles: titles.length ? titles : undefined };
    remaining -= bytes(JSON.stringify(item)) + (items.length ? 1 : 0);
    if (remaining < 0) break;
    items.push(item);
  }
  return { day, start, messages: items.reverse(), trimmed: items.length < messages.length || undefined };
}

export function contextFor(history: ChatMessage[], now: Date, refs: Conversation[] = [], saved: AssistantProfile["notes"] = []) {
  const notes = saved.length ? saved.map(n => n.text) : undefined;
  const broughtIn = refs.length ? refs.slice(0, 3).map(excerpt) : undefined;
  const today = dateKey(now);
  const messages = history.filter(m => shareable(m) && dateKey(new Date(m.at)) === today).slice(-20).flatMap(({ ask, answer }) => {
    const items = [{ role: "user", text: ask }];
    if (answer?.kind === "text" && answer.text) items.push({ role: "assistant", text: answer.text });
    return items;
  }).slice(-20);
  let context = JSON.stringify({ today, messages, broughtIn, notes });
  while (messages.length && bytes(context) >= 256 * 1024) {
    messages.shift();
    context = JSON.stringify({ today, messages, broughtIn, notes, trimmed: true });
  }
  return context;
}

export function startTurn(message: string, history: ChatMessage[], now: Date, planner: PlannerView,
  profile: AssistantProfile, provider: Provider, update: (answer: TextAnswer, finished: boolean) => void, refs: Conversation[] = []) {
  const turn = crypto.randomUUID();
  let answer: TextAnswer = { kind: "text", text: "", steps: [], proposal: null, end: "stopped" };
  let ended = false;
  function finish(end: TextAnswer["end"], error?: string, settings = false) {
    if (ended) return;
    ended = true;
    events.close();
    update({ ...answer, end, error, settings }, true);
  }
  function cancel() {
    if (ended) return;
    finish("stopped");
    void stop(turn).catch(() => {});
  }
  const events = channel(event => {
    switch (event.type) {
      case "done": case "stopped": return finish(event.type);
      case "failed": return finish("failed", failure(provider, event.reason), ["Key", "Model", "Store"].includes(event.reason));
      case "text":
        if (!answer.changeRule) answer = { ...answer, text: answer.text + event.delta };
        break;
      case "tool": {
        const { content, step, proposal } = runTool(event.name, event.arguments, planner, now);
        if (step) answer = { ...answer, steps: [...answer.steps, step] };
        if (proposal && decide(profile, proposal, "model", now) === "refuse") {
          answer = { ...answer, changeRule: true, text: refusal(profile, proposal), proposal: null };
          void reply(turn, event.callId, "Nothing proposed. Nothing saved.").catch(cancel);
        } else {
          if (proposal) answer = { ...answer, proposal: { value: proposal, state: "open" } };
          void reply(turn, event.callId, content).catch(cancel);
        }
        break;
      }
    }
    update(answer, false);
  });
  void send(turn, contextFor(history, now, refs, profile.notes), message, events).catch(reason => {
    finish("failed", reason === "Other" ? "Another answer is in progress. Try again when it finishes." : failure(provider, reason));
  });
  return cancel;
}
