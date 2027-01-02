import { useState, type RefObject } from "react";
import { Icon } from "../../ui/primitives/Icon";
import { conversationLabel, findIn, type Conversation } from "../../state/conversations";
import { when } from "./BroughtIn";
import type { Selection } from "./FindPanel";
import { bytes } from "./modelTools";
import { CommandList } from "./CommandList";
import { matchCommands, type Command } from "./commands";

interface Props {
  autoFocus: boolean;
  name: string;
  list: Conversation[];
  today: string;
  selection: Selection;
  connected: boolean;
  stop?: () => void;
  command: (name: Command) => void;
  input: RefObject<HTMLTextAreaElement | null>;
  send: (text: string) => void;
}

export function Composer({ autoFocus, name, input, send, command, connected, stop, list, today, selection }: Props) {
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [tooLong, setTooLong] = useState(false);
  const matches = dismissed ? null : matchCommands(draft);
  const mention = dismissed || selection.held.length >= 3 ? null : draft.match(/(?:^|\s)@(\S*)$/);
  const choices = mention ? findIn(list, mention[1]!).filter(c => c !== selection.ongoing && !selection.held.includes(c)) : null;
  const options = choices ?? matches;
  function bring(c: Conversation) {
    selection.add(c);
    change(draft.slice(0, draft.lastIndexOf("@")));
  }
  function change(value: string) {
    setTooLong(false);
    setDraft(value);
    setSelected(0);
    setDismissed(false);
  }
  function pick(name: Command) {
    if (stop) return;
    change("");
    command(name);
  }
  function submit() {
    if (!draft.trim()) return;
    if (choices?.[selected]) return bring(choices[selected]);
    if (matches) {
      const name = matches[selected];
      if (name) pick(name);
      return;
    }
    if (stop) return;
    if (connected && bytes(draft) > 32 * 1024) {
      setTooLong(true);
      return;
    }
    send(draft);
    change("");
  }
  return (
    <>
      {tooLong && <p className="red-text" role="alert">This message is too long. Shorten it to 32 KiB or less.</p>}
      <div className="ap-field">
        {matches && <CommandList {...{ matches, selected, pick }} />}
        {choices && <div className="ap-commands" role="listbox" aria-label="Conversations" id="mentions">
          {!choices.length && <p>Nothing matches</p>}
          {choices.map((c, i) => (
            <button key={c.id} role="option" aria-selected={i === selected} id={"mention-" + i} tabIndex={-1}
              onMouseDown={e => e.preventDefault()} onClick={() => bring(c)}>
              <small>{when(c, today)}</small> {conversationLabel(c)}
            </button>
          ))}
        </div>}
        <textarea autoFocus={autoFocus} aria-controls={choices ? "mentions" : matches ? "commands" : undefined}
          aria-activedescendant={choices?.[selected] ? "mention-" + selected : matches?.[selected] ? "command-" + matches[selected] : undefined} ref={input} rows={1} placeholder={"Message " + name + ", or @ to bring one in"} aria-label="Ask about your day"
          value={draft} onChange={e => change(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.shiftKey) return;
            if (options && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setDismissed(true);
              return;
            }
            if (options?.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              const next = (selected + (e.key === "ArrowUp" ? -1 : 1) + options.length) % options.length;
              setSelected(next);
              if (choices) document.getElementById("mention-" + next)?.scrollIntoView?.({ block: "nearest" });
              return;
            }
            if (e.key === "Enter" || (options?.length && e.key === "Tab")) {
              e.preventDefault();
              submit();
            }
          }} />
        <button aria-label={stop ? "Stop" : "Send"} disabled={!stop && !draft.trim()} onClick={stop ?? submit}>
          {stop ? "Stop" : <Icon name="up" />}
        </button>
      </div>
    </>
  );
}
