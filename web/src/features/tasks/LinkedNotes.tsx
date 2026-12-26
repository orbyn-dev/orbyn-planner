import { useEffect, useState } from "react";
import { useAuth } from "../../state/account";
import { useSyncState } from "../../state/sync";
import { readNoteLink, noteAppLink, type LinkedNote } from "../../core/planner/noteLinks";
import { readNoteLinkIndex } from "../../data/account/noteLinkIndex";

/** Notes Designs 2be4f2d planner-task: note titles with Open in Notes. */
export function LinkedNotes({ taskId, onShowAll }: { taskId: string; onShowAll?: () => void }) {
  const auth = useAuth(), sync = useSyncState();
  const [links, setLinks] = useState<LinkedNote[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const session = auth?.session, services = auth?.services;
    if (!session || auth?.status !== "signedIn" || !services || import.meta.env.VITE_ECOSYSTEM_SYNC !== "1") return;
    let active = true;
    void services.engine.run(session, engine => {
      if (!engine.sync) throw new Error("The sync engine is unavailable.");
      const found: LinkedNote[] = [];
      for (const [zone, ids] of Object.entries(readNoteLinkIndex(engine.sync) ?? {})) for (const id of ids) {
        const raw = engine.sync.record(zone, id);
        if (!raw) continue;
        const link = readNoteLink(zone, id, JSON.parse(raw), session.accountId);
        if (link && link.active && link.taskId === taskId) found.push(link);
      }
      return found;
    }).then(value => { if (active) { setLinks(value); setError(""); } }).catch(() => { if (active) setError("Couldn’t load linked notes. Try syncing again."); });
    return () => { active = false; };
  }, [taskId, auth?.session, auth?.services, auth?.status, sync?.lastSyncedAt]);
  if (import.meta.env.VITE_ECOSYSTEM_SYNC !== "1") return null;
  if (onShowAll && (auth?.status !== "signedIn" || !auth.session || !auth.services)) return null;
  if (onShowAll && links === null && !error) return <section aria-label="Linked notes" aria-busy="true" className="current-notes">
    <div className="bh"><b>Notes</b></div>
  </section>;
  const current = (links ?? []).filter(link => link.accountId === auth?.session?.accountId && link.taskId === taskId);
  if (onShowAll && !current.length && !error) return null;
  return <section aria-label="Linked notes" className={onShowAll ? "current-notes" : undefined} data-testid={onShowAll ? "today-current-notes" : undefined}>
    <div className="bh"><b>Notes</b><span>{current.length} linked</span></div>
    {current.slice(0, onShowAll ? 3 : undefined).map(link => {
      const url = noteAppLink(import.meta.env.VITE_NOTES_URL, link.accountId, link.noteId);
      return <div className="note-links" key={link.id}><b>{link.noteTitle}</b>{url && <a aria-label={onShowAll ? `Open ${link.noteTitle} in Orbyn Notes` : undefined} href={url.href} target="_blank" rel="noopener noreferrer">Open in Notes</a>}</div>;
    })}
    {onShowAll && current.length > 3 && <button className="link-btn" onClick={onShowAll}>Show all {current.length}</button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
