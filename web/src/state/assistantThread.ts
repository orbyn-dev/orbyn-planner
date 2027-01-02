import { dateKey } from "../core/planner/dates";
import type { Chat, ChatMessage } from "./assistantChats";

export interface ThreadMessage extends ChatMessage { chatId: string; day: string }

function newestFirst(a: Chat, b: Chat) {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    || Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id);
}

export function threadOf(chats: readonly Chat[]): ThreadMessage[] {
  const messages = new Map<string, ThreadMessage>();
  for (const chat of [...chats].sort(newestFirst)) {
    for (const m of chat.messages) {
      if (!messages.has(m.id)) messages.set(m.id, { ...m, chatId: chat.id, day: dateKey(new Date(m.at)) });
    }
  }
  return [...messages.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
}

export function writeTarget(chats: readonly Chat[], day: string): string | null {
  const today = chats.filter(chat => dateKey(new Date(chat.createdAt)) === day);
  return today.sort(newestFirst)[0]?.id ?? null;
}
