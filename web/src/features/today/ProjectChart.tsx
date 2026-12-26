import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatDueLong, MONTHS, parseDue, WEEKDAYS } from "../../core/planner/dates";
import { daysBetween } from "../../core/planner/wall";
import type { ProjectProgress } from "../projects";

const shortDate = (day: string) => {
  const { date } = parseDue(day);
  return `${date.getDate()} ${MONTHS[date.getMonth()]!.slice(0, 3)}`;
};

const counted = (done: number, total: number) => `${done} of ${total} ${total === 1 ? "task" : "tasks"}`;

/** Room for any one of these words: they share one cell, so it is as wide as the widest in whatever font is used. */
const Widest = ({ of }: { of: readonly string[] }) =>
  <span className="pc-widest">{of.map((word) => <span key={word} data-w={word.slice(0, 3)} />)}</span>;

/** The plot's shapes on a 0 to 100 square: x is the days from start to end, y falls as tasks finish. */
function plot({ points, start, end, goal, total }: ProjectProgress) {
  const span = Math.max(1, daysBetween(start, end));
  const x = (days: number) => (days / span) * 100;
  const corner = (days: number, done: number) => `${x(days).toFixed(2)},${(100 - (done / total) * 100).toFixed(2)}`;
  // There is one point per day, so a point's index is its distance from the start.
  const line = [corner(0, points[0]!.done)];
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1]!.done;
    if (points[i]!.done !== before) line.push(corner(i, before), corner(i, points[i]!.done));
  }
  const last = points.length - 1;
  line.push(corner(last, points[last]!.done));
  return {
    span,
    x,
    line: line.join(" "),
    area: `${line.join(" ")} ${x(last).toFixed(2)},100 0,100`,
    pace: goal ? `M0 100L${x(daysBetween(start, goal)).toFixed(2)} 0` : null,
  };
}

/** A project's number line and its progress by day. The day being read stays here, so reading re-renders nothing else. */
export function ProjectChart({ name, progress, detail }: { name: string; progress: ProjectProgress; detail: string }) {
  const [day, setDay] = useState<string | null>(null);
  const describedBy = useId();
  const shape = useMemo(() => plot(progress), [progress]);
  const { points, start, end, goal, total, pace } = progress;
  const last = points.length - 1;
  const today = points[last]!;
  const index = day === null ? last : Math.max(0, Math.min(last, daysBetween(start, day)));
  const shown = points[index]!;
  const reading = index !== last;
  const now = parseDue(today.day).date;
  const label = (value: string) => formatDueLong(value, now);
  // Today is never stored, so a chart that is not being read follows it past midnight.
  const select = (next: number) => setDay(next >= last ? null : points[Math.max(0, next)]!.day);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const steps: Record<string, number> = {
      ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1,
      PageDown: index - 7, PageUp: index + 7, Home: 0, End: last,
    };
    if (event.key === "Escape" && reading) setDay(null);
    else if (Object.hasOwn(steps, event.key)) select(steps[event.key]!);
    else return;
    event.preventDefault();
  };
  const onPointer = (event: PointerEvent) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    if (width > 0) select(Math.round(((event.clientX - left) / width) * shape.span));
  };
  const rest = () => setDay(null);
  const dot = (at: number, done: number) => <i className="pc-pt" style={{ left: `${shape.x(at)}%`, bottom: `${(done / total) * 100}%` }} />;
  const right = goal && goal > today.day ? shortDate(end) : "Today";
  const todayAt = shape.x(last);

  return <>
    <div className="pc-sum">
      <div className="pc-row"><b>{shown.percent}%</b><span>{counted(shown.done, total)} · {reading ? label(shown.day) : detail}</span></div>
      {/* Unseen, unread copies of today's line and the widest reading keep the height still, so the plot never moves under the pointer. */}
      <div className="pc-row pc-size" aria-hidden="true"><b data-w={`${today.percent}%`} /><span data-w={`${counted(today.done, total)} · ${detail}`} /></div>
      <div className="pc-row pc-size" aria-hidden="true">
        <b data-w="100%" />
        <span>
          <span data-w={`${counted(total, total)} ·`} /> <Widest of={WEEKDAYS} /> <span data-w="00" /> <Widest of={MONTHS} />
          {parseDue(start).date.getFullYear() !== now.getFullYear() && <> <span data-w="0000" /></>}
        </span>
      </div>
    </div>
    <div className="pc-chart" role="slider" tabIndex={0} aria-label={`${name} progress by day`} aria-describedby={describedBy}
      aria-valuemin={0} aria-valuemax={last} aria-valuenow={index}
      aria-valuetext={`${label(shown.day)}: ${shown.percent}%, ${counted(shown.done, total)}`}
      onKeyDown={onKeyDown} onBlur={rest}>
      <div className="pc-plot" onPointerDown={onPointer} onPointerMove={onPointer} onPointerLeave={rest} onPointerCancel={rest}>
        <i className="pc-grid" style={{ bottom: "100%" }} /><i className="pc-grid" style={{ bottom: "50%" }} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon className="pc-area" points={shape.area} />
          {shape.pace && <path className="pc-pace" d={shape.pace} />}
          <polyline className="pc-line" points={shape.line} />
        </svg>
        {reading && <><i className="pc-cross" style={{ left: `${shape.x(index)}%` }} />{dot(index, shown.done)}</>}
        {dot(last, today.done)}
      </div>
      <div className="pc-xl" aria-hidden="true">
        <span>{shortDate(start)}</span>
        {right !== "Today" && todayAt > 30 && todayAt < 72 && <span style={{ left: `${todayAt}%` }}>Today</span>}
        <span>{right}</span>
      </div>
      <span className="visually-hidden" id={describedBy}>{today.percent}% done.{pace !== null && ` Pace needed today: ${Math.round(pace)}%.`}</span>
    </div>
  </>;
}
