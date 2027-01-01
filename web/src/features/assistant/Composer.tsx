import { useState, type RefObject } from "react";
import { Icon } from "../../ui/primitives/Icon";
import { bytes } from "./modelTools";
import { CommandList } from "./CommandList";
import { matchCommands, type Command } from "./commands";

interface Props {
  connected: boolean;
  stop?: () => void;
  command: (name: Command) => void;
  input: RefObject<HTMLTextAreaElement | null>;
  send: (text: string) => void;
}

export function Composer({ input, send, command, connected, stop }: Props) {
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [tooLong, setTooLong] = useState(false);
  const matches = dismissed ? null : matchCommands(draft);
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
        <textarea aria-controls={matches ? "commands" : undefined}
          aria-activedescendant={matches?.[selected] ? "command-" + matches[selected] : undefined} ref={input} rows={1} placeholder={connected ? "Ask anything, or type / for commands" : "Ask about your day, or type /"} aria-label="Ask about your day"
          value={draft} onChange={e => change(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.shiftKey) return;
            if (matches && e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setDismissed(true);
              return;
            }
            if (matches?.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setSelected((selected + (e.key === "ArrowUp" ? -1 : 1) + matches.length) % matches.length);
              return;
            }
            if (e.key === "Enter" || (matches?.length && e.key === "Tab")) {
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
