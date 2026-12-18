import { setSettingsTarget } from "../../state/settingsTarget";
import { useRouter } from "../../state/router";
import { useUi } from "../../ui/product/UiProvider";
import { accountPageUrl } from "../../lib/site";
import { protectionId, useNotifications } from "../../state/notifications";

/**
 * Notifications: one list. Unread is a small dot; a reminder that is due is the only amber. So far two kinds:
 * account-protection notices (linking directly to account.orbyn.dev/protection) and reminders that came due (nf-notifications).
 */
export function NotificationsPage() {
  const { reminders, protection, unread, isRead, markRead, markAllRead } = useNotifications();
  const ui = useUi();
  const { navigate } = useRouter();
  const empty = reminders.length === 0 && !protection;

  if (empty) {
    return (
      <div className="pg">
        <div className="pg-head"><h1>Notifications</h1><span className="page-sub">All caught up</span></div>
        <div className="empty ntf-empty">
          <h2>No notifications</h2>
          <button
            type="button"
            className="ghost sm"
            onClick={() => {
              setSettingsTarget("Notifications");
              navigate("/settings");
            }}
          >
            Notification settings
          </button>
        </div>
      </div>
    );
  }
  const protId = protection ? protectionId(protection.seq) : null;
  const protRead = protId ? isRead(protId) : true;
  return (
    <div className="pg">
      <div className="pg-head">
        <h1>Notifications</h1>
        <span className="page-sub">{unread > 0 ? `${unread} unread` : "All caught up"}</span>
        <div className="pg-acts">
          <button type="button" className="btn ghost sm" disabled={unread === 0} onClick={markAllRead}>Mark all as read</button>
        </div>
      </div>
      <div className="ntf-wrap">
        {protection && protId && (
          <>
            <div className="ntf-grp"><span>Account</span><span>1</span></div>
            <ul className="notif-list">
              <li className={protRead ? "ntf-row" : "ntf-row ntf-account"}>
                <span className={protRead ? "ntf-dot none" : "ntf-dot ink"} aria-label={protRead ? undefined : "Unread"} />
                <span className="ntf-what">
                  <b>Data protection changed</b>{" "}
                  <span className="t3">— Your account protection was updated.</span>
                </span>
                <a
                  className="btn ghost sm"
                  href={accountPageUrl("/protection")}
                  target="_blank"
                  rel="noopener noreferrer"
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
            <div className="ntf-grp"><span>Reminders</span><span>{reminders.length}</span></div>
            <ul className="notif-list">
              {reminders.map((r) => (
                <li className="ntf-row" key={r.id}>
                  <span className={isRead(r.id) ? "ntf-dot none" : "ntf-dot amber"} aria-label={isRead(r.id) ? undefined : "Unread"} />
                  <span className="ntf-what">{r.text}</span>
                  <button
                    type="button"
                    className="btn ghost sm"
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
    </div>
  );
}
