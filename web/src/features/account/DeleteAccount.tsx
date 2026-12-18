import { accountPageUrl } from "../../lib/site";
import { useAuth } from "../../state/account";
import { CANCEL_FAILED_TEXT, deletionDay, useDeletionScheduledAt } from "../../state/deletionNotice";
import { BusyButton } from "../../ui/primitives/BusyButton";
import { useCancelDeletion } from "./DeletionBanner";

/**
 * The Delete account row in Settings · Privacy, under Export your data.
 * Hands off account-wide deletion to standalone account.orbyn.dev/delete-account (Planner Designs #settings-privacy).
 * While a deletion is already scheduled on the account, it shows the scheduled date with Cancel deletion.
 * Only a signed-in device shows it.
 */
export function DeleteAccountRow() {
  const auth = useAuth();
  const scheduled = useDeletionScheduledAt();
  const { cancel, busy, failed } = useCancelDeletion();
  if (!auth?.session) return null;
  if (scheduled) {
    return (
      <div className="srow">
        <div className="lab2">
          <b>Deletion scheduled for {deletionDay(scheduled)}</b>
          {failed ? <small className="err" role="alert">{CANCEL_FAILED_TEXT}</small> : <small>Everything still works until then. Cancel any time.</small>}
        </div>
        <BusyButton className="btn sm" busy={busy} idle={failed ? "Try again" : "Cancel deletion"} working="Cancelling…" onClick={() => void cancel()} />
      </div>
    );
  }
  return (
    <div className="kv" style={{ height: "auto", minHeight: "var(--sp-52)", padding: "var(--sp-6) 0", borderTop: "var(--bw) solid var(--line)" }}>
      <span style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
        Delete account
        <small className="t3" style={{ fontSize: "var(--fs-12)" }}>Deletes your Orbyn account across every app</small>
      </span>
      <b>
        <a
          href={accountPageUrl("/delete-account")}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: "var(--red)", textDecoration: "none" }}
        >
          Delete account ↗
        </a>
      </b>
    </div>
  );
}
