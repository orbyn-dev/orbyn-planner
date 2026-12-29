import { useEffect, useRef, useState } from "react";
import { dateKey, formatTime, MONTHS, shortDay } from "../../core/planner/dates";
import { daysBetween } from "../../core/planner/wall";
import { changeChat, type Chat } from "../../state/assistantChats";
import { Icon } from "../../ui/primitives/Icon";
import { useDialog } from "../../ui/primitives/useDialog";

interface Props {
  account: string | null;
  chats: Chat[];
  id: string;
  today: string;
  close: () => void;
  pick: (id: string) => void;
  remove: (chat: Chat) => void;
}

export function ChatsMenu({ account, chats, id, today, close, pick, remove }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, close, true, false);
  const [query, setQuery] = useState("");
  const [rename, setRename] = useState<string>();
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest('.assistant header [aria-haspopup="dialog"]') && !ref.current?.contains(e.target)) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [close]);
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const results = chats.filter(c => matches(c.name) || c.messages.some(m => matches(m.ask)));
  const groups = ["Today", "Yesterday", "Last 7 days", "Earlier"];
  return (
    <div className="ap-chats" role="dialog" aria-label="Chats" ref={ref}>
      <div className="ap-line">
        <Icon name="search" small />
        <input data-autofocus placeholder="Find a chat" aria-label="Find a chat" value={query} onChange={e => setQuery(e.target.value)} />
        <button aria-label="Close" onClick={close}><Icon name="x" /></button>
      </div>
      {!results.length && <p>{query.trim() ? "No chats match." : "No chats yet."}</p>}
      {groups.map((group, index) => {
        const rows = results.filter(c => {
          const age = daysBetween(dateKey(new Date(c.updatedAt)), today);
          return index === (age <= 0 ? 0 : age === 1 ? 1 : age < 7 ? 2 : 3);
        });
        return rows.length > 0 && (
          <section key={group}>
            <h2 className="ledger-heading">{group}</h2>
            {rows.map(chat => {
              const date = new Date(chat.updatedAt);
              function save(value: string) {
                const name = value.trim();
                if (name) void changeChat(account, chat.id, c => c && { ...c, name }, chat);
                setRename(undefined);
              }
              return (
                <div key={chat.id} className="ap-line">
                  {rename === chat.id ? (
                    <input autoFocus aria-label="Chat name" defaultValue={chat.name} onBlur={e => save(e.target.value)}
                      onKeyDownCapture={e => {
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === "Enter") save(e.currentTarget.value);
                        if (e.key === "Escape") { e.stopPropagation(); setRename(undefined); }
                      }} />
                  ) : <>
                    <button aria-current={chat.id === id} onClick={() => pick(chat.id)}>{chat.name}</button>
                    <small>{index < 2 ? formatTime(date) : index === 2 ? shortDay(date) : date.getDate() + " " + MONTHS[date.getMonth()]!.slice(0, 3)}</small>
                    <button aria-label="Rename" onClick={() => setRename(chat.id)}><Icon name="edit" small /></button>
                    <button aria-label="Delete" className="red-text" onClick={() => remove(chat)}><Icon name="x" small /></button>
                  </>}
                </div>
              );
            })}
          </section>
        );
      })}
      <small>Chats are kept on this device.</small>
    </div>
  );
}
