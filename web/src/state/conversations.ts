import { dateKey } from "../core/planner/dates";
import type { ChatMessage } from "./assistantChats";
import type { ThreadMessage } from "./assistantThread";

export interface Conversation { id: string; day: string; start: string; messages: ThreadMessage[] }

export const CONVERSATION_GAP = 60 * 60_000;

export function conversationsOf(thread: readonly ThreadMessage[]): Conversation[] {
  const conversations: Conversation[] = [];
  let previous = 0;
  for (const message of thread) {
    const current = conversations.at(-1);
    const at = Date.parse(message.at);
    if (!current || current.day !== message.day || at - previous >= CONVERSATION_GAP) {
      conversations.push({ id: message.id, day: message.day, start: message.at, messages: [message] });
    } else {
      current.messages.push(message);
    }
    previous = at;
  }
  return conversations;
}

export function planTitles({ answer }: ThreadMessage) {
  const plan = answer?.kind === "proposal" ? answer : answer?.kind === "text" ? answer.proposal : null;
  return plan?.value.rows.map(row => row.title) ?? [];
}

export function firstText({ answer, at }: ChatMessage) {
  if (answer?.kind === "note") return "I'll remember: " + answer.text + (/[.!?]$/.test(answer.text) ? "" : ".");
  if (answer?.kind === "noteError") return answer.text;
  if (answer?.kind === "before") {
    const { event, rows } = answer;
    const today = dateKey(new Date(at)) + "T";
    const count = rows.length === 1 ? "One thing is" : rows.length === 2 ? "Two things are" : rows.length + " things are";
    const tasks = rows.map(r => r.due?.startsWith(today)
      ? r.title + ", due " + r.due.slice(11)
      : r.title + ", which is waiting for your review");
    const list = tasks.length === 2 ? tasks.join(", and ") : new Intl.ListFormat("en").format(tasks);
    return event.title + " starts at " + event.start.slice(11) + ". " + count + " still open before it: "
      + list + ".";
  }
  if (answer?.kind === "review" && answer.ledger) {
    const { planned, done, left, unplannedDone } = answer.ledger;
    return "Your day: " + planned + " planned, " + done + " done, " + left + " left. "
      + unplannedDone.length + " more finished that were not planned.";
  }
  if (answer?.kind === "proposal") return "Morning plan";
  return answer?.kind === "text" && answer.text ? answer.text : "Evening review";
}

export function conversationLabel({ messages }: Conversation) {
  return messages.find(m => m.ask)?.ask || firstText(messages[0]!);
}

export function findIn(list: readonly Conversation[], query: string): Conversation[] {
  const words = query.trim().toLowerCase();
  return list.filter(c => !words || c.messages.some(m => [
    m.ask || firstText(m), m.answer?.kind === "text" ? m.answer.text
      : m.answer?.kind === "note" || m.answer?.kind === "noteError" ? firstText(m) : "", ...planTitles(m),
  ].some(text => text.toLowerCase().includes(words)))).reverse();
}
