import { useState } from "react";
import { parseDue } from "../../core/planner/dates";
import { usePlannerAccountId } from "../../state/account";
import { changeChat, type ChatAnswer } from "../../state/assistantChats";
import { useAssistantProfile } from "../../state/assistantProfile";
import type { ThreadMessage } from "../../state/assistantThread";
import { firstText } from "../../state/conversations";
import { usePlannerSelector } from "../../state/store";
import { useUi } from "../../ui/product/UiProvider";
import { highlight } from "./FindPanel";

export function Before({ message, answer, query, tomorrow }: {
  message: ThreadMessage;
  answer: Extract<ChatAnswer, { kind: "before" }>;
  query?: string;
  tomorrow?: () => void;
}) {
  const account = usePlannerAccountId();
  const { profile, change } = useAssistantProfile();
  const ui = useUi();
  const tasks = usePlannerSelector(s => s.tasks);
  const [why, setWhy] = useState(false);
  const { rows, event } = answer;
  const task = rows.find(r => tasks.some(t => t.id === r.taskId && !t.deletedAt));
  const minutes = +parseDue(event.start).date / 60_000 - Math.floor(Date.parse(message.at) / 60_000);
  function close() {
    void changeChat(account, message.chatId, c => c && ({ ...c, messages: c.messages.map(m =>
      m.id === message.id && m.answer?.kind === "before" ? { ...m, answer: { ...m.answer, closed: true } } : m) }));
  }
  return <>
    <p>{highlight(firstText(message), query)}</p>
    {answer.closed ? <>
      <div className="ap-ask">Not now</div>
      <p>OK. I won't bring this up again today.</p>
    </> : <>
      <div className="ap-line"><div className="ap-actions">
        {task && <button className="ghost" onClick={() => ui.openTask(task.taskId)}>Open task</button>}
        {tomorrow && <button className="ghost" onClick={tomorrow}>Review tomorrow instead</button>}
        <button className="ghost" onClick={close}>Not now</button>
      </div></div>
      <button className="ghost ledger-heading" aria-expanded={why} onClick={() => setWhy(!why)}>Why now?</button>
      {why && <>
        <p>{minutes} minutes are left before your next event. Read from today's tasks and calendar.
          {" "}{event.title} at {event.start.slice(11)}. Tasks: {rows.map(r => r.title).join(", ")}.</p>
        {profile?.speak === "never" ? <p>Messages before events are off.</p>
          : <button className="ghost" onClick={() => change({ speak: "never" })}>Turn these off</button>}
      </>}
    </>}
  </>;
}
