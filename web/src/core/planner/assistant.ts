import type { LedgerRow } from "./dayLedger";
import type { Repeat } from "./repeat";
import type { Priority } from "./types";

export interface FocusAnswer {
  minutesFree: number | null;
  first: LedgerRow[];
  canWait: LedgerRow[];
}

export interface ProgressAnswer {
  planned: number;
  done: number;
  left: number;
  byProject: { projectId: string | null; planned: number; done: number }[];
}

export interface ProposalRow {
  id: string;
  taskId: string | null;
  title: string;
  projectId: string | null;
  due: string | null;
  reminder: number | null;
  wasDue: string | null;
  create: { listId: string | null; priority: Priority; repeat: Repeat | null } | null;
}

export interface Proposal {
  wholeDay?: boolean;
  day: string;
  rows: ProposalRow[];
  skippedRepeating: number;
}
