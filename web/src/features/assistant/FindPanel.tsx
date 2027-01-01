import { useState } from "react";
import { conversationLabel, findIn, type Conversation } from "../../state/conversations";
import { Icon } from "../../ui/primitives/Icon";
import { when } from "./BroughtIn";

export function highlight(text: string, query = "") {
  if (!query) return text;
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.split(new RegExp("(" + literal + ")", "gi")).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part);
}

export interface Selection {
  ongoing?: Conversation;
  held: Conversation[];
  add: (c: Conversation) => void;
}

export function UseInChat({ item, selection }: { item: Conversation; selection: Selection }) {
  if (item === selection.ongoing) return null;
  const added = selection.held.some(c => c.id === item.id);
  return <button className="ghost" disabled={added || selection.held.length >= 3} onClick={() => selection.add(item)}>
    {added ? "In your message" : "Use in chat"}
  </button>;
}

export function FindPanel({ list, today, selected, selection, open, close }: {
  list: Conversation[]; today: string; selected?: string; selection: Selection;
  open: (c: Conversation, query: string) => void; close: () => void;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim();
  const results = findIn(list, words);
  return (
    <aside className="ap-find" onKeyDown={e => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    }}>
      <div className="ap-line">
        <Icon name="search" />
        <input autoFocus autoComplete="off" spellCheck={false} aria-label="Find in this chat" placeholder="Find in this chat"
          value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && results[0]) open(results[0], words);
          }} />
        <button className="ghost" aria-label="Close panel" onClick={close}><Icon name="x" /></button>
      </div>
      <h2>{!results.length ? "Nothing matches" : words ? results.length + " found" : "Latest first"}</h2>
      {results.map(c => <div key={c.id} className="ap-line ap-result" aria-current={selected === c.id}>
        <button onClick={() => open(c, words)}>
          <small>{when(c, today)}</small>{highlight(conversationLabel(c), words)}
        </button>
        <UseInChat item={c} selection={selection} />
      </div>)}
    </aside>
  );
}
