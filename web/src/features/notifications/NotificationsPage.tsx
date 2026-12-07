import { setSettingsTarget } from "../../state/settingsTarget";
import { useRouter } from "../../state/router";
import { useUi } from "../../ui/product/UiProvider";
import { PageHeader } from "../../ui/primitives/EmptyState";
import { accountPageUrl } from "../../lib/site";
import { protectionId, useNotifications } from "../../state/notifications";

/**
 * Notifications: one list. Unread is a small dot; a reminder that is due is the only amber. So far two kinds:
 * account-protection notices (linking directly to account.orbyn.dev/protection) and reminders that came due.
 */
export function NotificationsPage() {
  const { reminders, protection, unread, isRead, markRead, markAllRead } = useNotifications();
  const ui = useUi();
  const { navigate } = useRouter();

  if (reminders.length === 0 && !protection) {
    return (
      <>
        <PageHeader title="Notifications" sub="All caught up" />
        <div className="pad">
          <div className="empty notif-empty">
            <h4>You’re all caught up</h4>
            <p>Reminders and changes to shared lists appear here.</p>
            <div className="empty-actions">
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setSettingsTarget("Notifications");
                  navigate("/settings");
                }}
              >
                Notification settings
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }
  const protId = protection ? protectionId(protection.seq) : null;
  const protRead = protId ? isRead(protId) : true;
  return (
    <>
      <PageHeader title="Notifications" sub={unread > 0 ? `${unread} unread` : "All caught up"}>
        <button type="button" className="ghost" disabled={unread === 0} onClick={markAllRead}>Mark all as read</button>
      </PageHeader>
      <div className="pad">
        {protection && protId && (
          <>
            <div className="bh" style={{ paddingTop: 0 }}><b>Account</b><span>1</span></div>
            <ul className="notif-list">
              <li className={protRead ? "row notif-row" : "row notif-row notif-account"}>
                <span
                  className={protRead ? "dot none" : "dot"}
                  style={protRead ? undefined : { background: "var(--t1)" }}
                  aria-label={protRead ? undefined : "Unread"}
                />
                <span className="what">
                  <b style={{ fontWeight: "var(--fw-medium)" }}>Data protection changed</b>{" "}
                  <span className="t3">— Your account protection was updated.</span>
                </span>
                <a
                  className="ghost"
                  href={accountPageUrl("/protection")}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "var(--t1)", textDecoration: "none" }}
                  onClick={() => markRead(protId)}
                >
                  Review in Orbyn Account ↗
                </a>
              </li>
            </ul>
          </>
        )}
        {reminders.length > 0 && (
          <>
            <div className="bh" style={protection ? undefined : { paddingTop: 0 }}><b>Reminders</b><span>{reminders.length}</span></div>
            <ul className="notif-list">
              {reminders.map((r) => (
                <li className="row notif-row" key={r.id}>
                  <span className={isRead(r.id) ? "dot none" : "dot amber"} aria-label={isRead(r.id) ? undefined : "Unread"} />
                  <span className="what">{r.text}</span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      markRead(r.id);
                      ui.openTask(r.taskId);
                    }}
                  >
                    Open task
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
