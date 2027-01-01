import type { ThreadMessage } from "./assistantThread";

export interface Conversation { id: string; day: string; start: string; messages: ThreadMessage[] }

export function conversationsOf(thread: readonly ThreadMessage[]): Conversation[] {
  const conversations: Conversation[] = [];
  let previous = 0;
  for (const message of thread) {
    const current = conversations.at(-1);
    const at = Date.parse(message.at);
    if (!current || current.day !== message.day || at - previous >= 60 * 60_000) {
      conversations.push({ id: message.id, day: message.day, start: message.at, messages: [message] });
    } else {
      current.messages.push(message);
    }
    previous = at;
  }
  return conversations;
}
