import { addDays, dateKey, formatTime, MONTHS, shortDay } from "../../core/planner/dates";
import type { DayLedger, LedgerRow } from "../../core/planner/dayLedger";
import { isDesktop } from "../../lib/platform";
import { useRouter } from "../../state/router";
import { setSettingsTarget } from "../../state/settingsTarget";
import type { ThreadMessage } from "../../state/assistantThread";
import { firstText } from "../../state/conversations";
import { Before } from "./Before";
import { usePlannerSelector } from "../../state/store";
import { LedgerList } from "../progress";
import { ProposalCard, type Edit, type Keep, type Plan, type Saved } from "./ProposalCard";
import { ReviewCard } from "./ReviewCard";
import type { Conversation } from "../../state/conversations";
import { reference } from "./BroughtIn";
import { highlight } from "./FindPanel";
import { UNKNOWN_ANSWER } from "./answers";

type Send = (text: string) => void;

function OpenSettings() {
  const { navigate } = useRouter();
  return <button className="ghost" onClick={() => { setSettingsTarget("Assistant"); navigate("/settings"); }}>Open settings</button>;
}

export function Starters({ send, unknown, connected }: { send: Send; unknown?: boolean; connected: boolean }) {
  return (
    <div className="ap-center">
      <h2>{unknown ? UNKNOWN_ANSWER.text : "Ask about your day"}</h2>
      {UNKNOWN_ANSWER.prompts.map(prompt => <button className="ghost" key={prompt} onClick={() => send(prompt)}>{prompt}</button>)}
      {!connected && (isDesktop() ? <>
        <small>Connect a model to ask anything. These four work without one.</small>
        <OpenSettings />
      </> : <small>To ask anything, use Planner on your computer. These four work here.</small>)}
    </div>
  );
}

export function Message({ message, day, ledger, send, active, connected, writing, retry, list, open, query, changeRule, undoable, keep, tomorrow }: {
  tomorrow?: () => void; changeRule: (button: HTMLButtonElement) => void; undoable?: Saved; keep: Keep;
  list: Conversation[]; open: (c: Conversation) => void; query?: string;
  day?: string; connected: boolean; writing: boolean; retry: () => void;
  active?: { plan: Plan; edit: Edit }; message: ThreadMessage; ledger: DayLedger; send: Send }) {
  const projects = usePlannerSelector(s => s.projects);
  const tasks = usePlannerSelector(s => s.tasks);
  const { answer } = message;
  const date = new Date(message.at);
  const label = day === ledger.day ? "Today" : shortDay(date) + " " + MONTHS[date.getMonth()]!.slice(0, 3);
  function live(row: LedgerRow): LedgerRow {
    const task = tasks.find(t => t.id === row.taskId && !t.deletedAt);
    if (!task) return { ...row, state: "dropped" };
    return ledger.rows.find(r => r.taskId === task.id) ?? ledger.unplannedDone.find(r => r.taskId === task.id)
      ?? { ...row, title: task.title, projectId: task.projectId, due: task.due, doneAt: task.completedAt, state: task.done ? "done" : "open" };
  }
  return (
    <>
      {day && <h2 className="ap-stamp">{label} {formatTime(date)}</h2>}
      {!!message.ask && <div className="ap-ask">
        {message.refs?.map((id, i) => {
          const c = list.find(item => item.id === id);
          return c ? <a key={i} href={"#" + encodeURIComponent(id)} onClick={e => {
            e.preventDefault();
            open(c);
          }}>{reference(c, ledger.day)}</a> : <small key={i}>Deleted</small>;
        })}
        {highlight(message.ask, query)}
      </div>}
      {answer?.kind === "note" && <div className="ap-answer">{highlight(firstText(message), query)}</div>}
      {answer?.kind === "noteError" && <div className="ap-failure ap-line">{highlight(answer.text, query)}</div>}
      {answer?.kind === "before" && <Before {...{ message, answer, query, tomorrow }} />}
      {answer?.kind === "unknown" && <Starters send={send} unknown connected={connected} />}
      {answer?.kind === "text" && <>
        {answer.steps.map((step, i) => <small key={i}>{step}</small>)}
        <div className="ap-answer">{highlight(answer.text, query)}{writing && <span className="ap-caret" />}</div>
        {answer.changeRule && <button className="ghost" onClick={e => changeRule(e.currentTarget)}>Change this</button>}
        {!writing && answer.end === "stopped" && <small>You stopped this answer.</small>}
        {!writing && answer.end === "failed" && <div className="ap-line ap-failure">
          <span>{answer.error}</span>
          {answer.settings && <OpenSettings />}
          {message.ask && <button className="ghost" onClick={retry}>Try again</button>}
        </div>}
        {answer.proposal && <ProposalCard query={query} plan={active?.plan ?? { kind: "proposal", ...answer.proposal }} edit={active?.edit} undoable={undoable} keep={keep} />}
      </>}
      {answer?.kind === "proposal" && <>
        {message.from && <h2 className="ledger-heading">{highlight(firstText(message), query)}</h2>}
        {active?.plan.state === "open" && !active.plan.value.rows[0]?.create
          && active.plan.value.day === dateKey(addDays(new Date(message.at), 1))
          && <p>Here is tomorrow, from what is still open today. Nothing is saved yet.</p>}
        <ProposalCard query={query} plan={active?.plan ?? answer} edit={active?.edit} undoable={undoable} keep={keep} />
      </>}
      {answer?.kind === "review" && <ReviewCard summary={message.from ? firstText(message) : undefined} review={answer} ledger={ledger} at={message.at} live={live} />}
      {answer?.kind === "focus" && (
        <>
          <small>Read today’s tasks and calendar</small>
          {answer.value.minutesFree !== null && <p>You have about {answer.value.minutesFree} minutes.</p>}
          <LedgerList title="Still to come" rows={answer.value.first.map(live)} />
          <LedgerList title="Can wait" rows={answer.value.canWait.map(live)} />
        </>
      )}
      {answer?.kind === "progress" && (
        <div className="ap-card">
          <div className="progress-counts">
            <h2><strong>{answer.value.planned}</strong> Planned</h2>
            <h2><strong>{answer.value.done}</strong> Done</h2>
            <h2><strong>{answer.value.left}</strong> Left</h2>
          </div>
          {answer.value.byProject.map(p => (
            <div className="ap-line" key={p.projectId ?? "none"}>
              <span>{projects.find(project => project.id === p.projectId)?.name ?? "No project"}</span>
              <small>{p.done} of {p.planned}</small>
            </div>
          ))}
          {!!answer.unplanned && <p>{answer.unplanned} more finished that were not planned.</p>}
        </div>
      )}
    </>
  );
}
