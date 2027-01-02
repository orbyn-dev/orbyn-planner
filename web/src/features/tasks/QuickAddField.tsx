import { useMemo, useState } from "react";
import { usePrefs } from "../../state/prefs";
import { useNow } from "../../state/clock";
import { useUi } from "../../ui/product/UiProvider";
import { usePlannerSelector, useStore } from "../../state/store";
import { describeParse, parseQuickAdd } from "./quickAdd";
import { Icon } from "../../ui/primitives/Icon";

/** `listId` is where a task goes when the words name no list of their own (the open list on the Lists page). */
export function QuickAddField({ listId, example = "Call Sam tomorrow 3pm #work !high", className, withIcon = false }: { listId?: string; example?: string; className?: string; /** The Lists pilot's quick add: the plus and the pill field. */ withIcon?: boolean } = {}) {
  const store = useStore();
  const lists = usePlannerSelector((state) => state.lists);
  const ready = usePlannerSelector((state) => state.ready);
  const ui = useUi();
  const now = useNow();
  const { prefs } = usePrefs();
  const [text, setText] = useState("");
  const [keep, setKeep] = useState(false);
  const typed = text.trim();
  const parsed = useMemo(
    () => (keep ? { title: typed, due: null, listId: null, priority: "none" as const, repeat: null } : parseQuickAdd(text, now, lists, prefs.weekStart)),
    [text, typed, keep, now, lists, prefs.weekStart],
  );
  const preview = keep ? "" : describeParse(parsed, lists, now);

  return (
    <div className={className ? `addbar ${className}` : "addbar"}>
    <form
      className={withIcon ? "quick-add-form" : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (!typed) return;
        const added = store.commands.ui.create({ title: parsed.title, due: parsed.due, listId: parsed.listId ?? listId, priority: parsed.priority, repeat: parsed.repeat });
        void added.then(task => { if (task) ui.showToast(`Added “${task.title}”`); });
        setText("");
      }}
    >
      {withIcon && <Icon name="plus" small />}
      <input
        className="field"
        aria-label="Add a task"
        placeholder={`Add a task: ${example}`}
        value={text}
        disabled={!ready}
        onChange={(e) => setText(e.target.value)}
      />
    </form>
    <div className="hint-row">
      <p className="hint" aria-live="polite">{preview}</p>
      {(preview !== "" || keep) && (
        <label className="check-row">
          <input type="checkbox" className="check" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          Keep as typed
        </label>
      )}
    </div>
    </div>
  );
}
