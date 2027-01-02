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

export function findIn(list: readonly Conversation[], query: string): Conversation[] {
  const words = query.trim().toLowerCase();
  return list.filter(c => !words || c.messages.some(m => [
    m.ask, m.answer?.kind === "text" ? m.answer.text : "", ...planTitles(m),
  ].some(text => text.toLowerCase().includes(words)))).reverse();
}
