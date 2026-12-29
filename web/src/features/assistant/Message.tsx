import { addDays, dateKey } from "../../core/planner/dates";
import type { DayLedger, LedgerRow } from "../../core/planner/dayLedger";
import type { ChatMessage } from "../../state/assistantChats";
import { usePlannerSelector } from "../../state/store";
import { LedgerList } from "../progress";
import { ProposalCard, type Edit, type Plan } from "./ProposalCard";
import { ReviewCard } from "./ReviewCard";
import { UNKNOWN_ANSWER } from "./answers";

type Send = (text: string) => void;

export function Starters({ send, unknown }: { send: Send; unknown?: boolean }) {
  return (
    <div className="ap-center">
      <h2>{unknown ? UNKNOWN_ANSWER.text : "Ask about your day"}</h2>
      {UNKNOWN_ANSWER.prompts.map(prompt => <button className="ghost" key={prompt} onClick={() => send(prompt)}>{prompt}</button>)}
    </div>
  );
}

export function Message({ message, ledger, send, active }: { active?: { plan: Plan; edit: Edit }; message: ChatMessage; ledger: DayLedger; send: Send }) {
  const projects = usePlannerSelector(s => s.projects);
  const tasks = usePlannerSelector(s => s.tasks);
  const { answer } = message;
  function live(row: LedgerRow): LedgerRow {
    const task = tasks.find(t => t.id === row.taskId && !t.deletedAt);
    if (!task) return { ...row, state: "dropped" };
    return ledger.rows.find(r => r.taskId === task.id) ?? ledger.unplannedDone.find(r => r.taskId === task.id)
      ?? { ...row, title: task.title, projectId: task.projectId, due: task.due, doneAt: task.completedAt, state: task.done ? "done" : "open" };
  }
  return (
    <>
      <div className="ap-ask">{message.ask}</div>
      {answer?.kind === "unknown" && <Starters send={send} unknown />}
      {answer?.kind === "proposal" && <>
        {active?.plan.state === "open" && !active.plan.value.rows[0]?.create
          && active.plan.value.day === dateKey(addDays(new Date(message.at), 1))
          && <p>Here is tomorrow, from what is still open today. Nothing is saved yet.</p>}
        <ProposalCard plan={active?.plan ?? answer} edit={active?.edit} />
      </>}
      {answer?.kind === "review" && <ReviewCard review={answer} ledger={ledger} at={message.at} live={live} />}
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
