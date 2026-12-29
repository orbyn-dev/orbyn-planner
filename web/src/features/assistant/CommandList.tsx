import { COMMANDS, type Command } from "./commands";

interface Props {
  matches: readonly Command[];
  selected: number;
  pick: (command: Command) => void;
}

export function CommandList({ matches, selected, pick }: Props) {
  return (
    <div className="ap-commands" role="listbox" aria-label="Commands" id="commands">
      {!matches.length && <p>No command with that name.</p>}
      {matches.map((name, i) => (
        <button key={name} role="option" aria-selected={i === selected} id={`command-${name}`} tabIndex={-1}
          onMouseDown={e => e.preventDefault()} onClick={() => pick(name)}>
          <b>/{name}</b> {COMMANDS.find(c => c.name === name)?.help}
        </button>
      ))}
    </div>
  );
}
