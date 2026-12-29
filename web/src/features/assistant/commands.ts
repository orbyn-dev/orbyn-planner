export type Command = "new" | "clear" | "chats" | "plan" | "review";

export const COMMANDS: readonly { name: Command; help: string }[] = [
  { name: "new", help: "Start a new chat. This one stays in your chats" },
  { name: "clear", help: "Clear the messages in this chat" },
  { name: "chats", help: "Find an earlier chat" },
  { name: "plan", help: "Plan tomorrow from what is left" },
  { name: "review", help: "Review today" },
];

export function matchCommands(draft: string): readonly Command[] | null {
  if (!/^\/[a-z]*$/i.test(draft)) return null;
  const prefix = draft.slice(1).toLowerCase();
  return COMMANDS.map(({ name }) => name).filter((name) => name.startsWith(prefix));
}
