import type { ReactNode } from "react";

export type StatusPillTone = "neutral" | "amber" | "red";

export interface StatusPillProps {
  tone?: StatusPillTone;
  /** A small dot before the label, in the label colour. */
  dot?: boolean;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * A borderless soft status pill. Neutral is quiet ink, amber is due, overdue or waiting on the person, red is a failure; no hairline or
 * box-shadow sits around it.
 */
export function StatusPill({ tone = "neutral", dot = false, icon, className, children }: StatusPillProps) {
  const classes = ["native-status-pill", className].filter(Boolean).join(" ");
  return (
    <span className={classes} data-tone={tone}>
      {icon !== undefined && icon !== null ? (
        <span className="native-status-pill-icon" aria-hidden="true">{icon}</span>
      ) : dot ? (
        <span className="native-status-pill-dot" aria-hidden="true" />
      ) : null}
      <span className="native-status-pill-label">{children}</span>
    </span>
  );
}

