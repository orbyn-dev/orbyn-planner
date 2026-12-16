import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/primitives/Icon";
import { PHONE_QUERY, useMediaQuery } from "../../ui/primitives/useMediaQuery";
import { formatTime } from "../../core/planner/dates";
import type { SyncState } from "../../state/services/syncController";

export type SyncStatus =
  | { kind: "synced"; devices: number }
  /** No account is syncing: everything is on this device. ("Connected" is not a Planner state.) */
  | { kind: "local" }
  | { kind: "syncing" }
  /** `lastSynced`: when this device last reached the server, if it ever did. */
  | { kind: "offline"; waiting: number; lastSynced?: string | null }
  | { kind: "error" }
  /** Changes did not reach this device's storage. Red: a failure. */
  | { kind: "unsaved"; reason: string }
  /** IndexedDB is missing, so nothing outlives this visit. */
  | { kind: "memory" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface WaitingChange {
  id: string;
  label: string;
  /** ISO time of the last local edit. */
  at: string;
}

/** The offline pill; tapping it lists the changes that have not left this device. */
function OfflinePill({ status, waiting, disabled = false }: { status: Extract<SyncStatus, { kind: "offline" }>; waiting: WaitingChange[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const phone = useMediaQuery(PHONE_QUERY);
  // On a phone the pill is a banner, and it says what is waiting for what (Planner Designs p-phone-offline).
  const text = status.waiting === 0 ? "Offline" : `Offline · ${plural(status.waiting, "change", "changes")} waiting${phone ? " to sync" : ""}`;
  if (status.waiting === 0 || waiting.length === 0) {
    return (
      <p className="pillx offline" role="status">
        <Icon name="cloudoff" small />
        {text}
      </p>
    );
  }
  return (
    <div className="sync-wrap">
      <p role="status" style={{ display: "contents" }}>
        <button type="button" className="pillx offline" aria-expanded={open} disabled={disabled} onClick={() => !disabled && setOpen(!open)}>
          <Icon name="cloudoff" small />
          {text}
        </button>
      </p>
      {open && !disabled && (
        <div className="card popover wait-pop" role="region" aria-label="Waiting to sync">
          <b>Waiting to sync</b>
          <p>
            {status.waiting === 1
              ? "This device is offline. Your change is saved here and reaches your other devices as soon as you’re back online."
              : "This device is offline. Your changes are saved here and reach your other devices as soon as you’re back online."}
          </p>
          {waiting.slice(0, 5).map((w) => (
            <div className="wait-row" key={w.id}>
              <span>{w.label}</span>
              <b>Edited {formatTime(new Date(w.at))}</b>
            </div>
          ))}
          {status.lastSynced && (
            <div className="wait-row">
              <span>Last synced</span>
              <b>{formatTime(new Date(status.lastSynced))}</b>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Motion Designs `syncline`: a state shows for at least this long, so a quick Syncing never flickers past. */
export const SYNC_STATE_MIN_MS = 1000;

/** The status to draw: a change of kind waits until the one on show has been there for SYNC_STATE_MIN_MS. */
function useHeldStatus(status: SyncStatus): SyncStatus {
  const [shown, setShown] = useState(status);
  const since = useRef<number | null>(null);
  useEffect(() => {
    since.current ??= Date.now(); // the first state is on show from when it was drawn
    if (status.kind === shown.kind) return;
    const wait = Math.max(0, SYNC_STATE_MIN_MS - (Date.now() - since.current));
    const timer = setTimeout(() => {
      since.current = Date.now();
      setShown(status);
    }, wait);
    return () => clearTimeout(timer);
  }, [status, shown.kind]);
  return status.kind === shown.kind ? status : shown;
}

/**
 * The sync pill. When the state changes the label cross-fades in place (150 ms: the new one is drawn fresh and fades in), and each
 * state shows for at least a second.
 */
export function SyncLine({ status, onRetry, waiting = [], disabled = false }: { status: SyncStatus; onRetry?: () => void; waiting?: WaitingChange[]; /** A dialog holds the background: the title-row sync controls must not act above its scrim. */ disabled?: boolean }) {
  const held = useHeldStatus(status);
  return (
    <Fragment key={held.kind}>
      <SyncState status={held} onRetry={onRetry} waiting={waiting} disabled={disabled} />
    </Fragment>
  );
}

function SyncState({ status, onRetry, waiting, disabled = false }: { status: SyncStatus; onRetry?: () => void; waiting: WaitingChange[]; disabled?: boolean }) {
  switch (status.kind) {
    case "synced":
      return <p className="pillx" role="status"><Icon name="check2" small />Synced · {status.devices === 1 ? "this device" : `${status.devices} devices`}</p>;
    case "local":
      return <p className="pillx" role="status">On this device</p>;
    case "syncing":
      return (
        <span className="st info" role="status">
          <span className="sd" />
          Syncing
        </span>
      );
    case "offline":
      return <OfflinePill status={status} waiting={waiting} disabled={disabled} />;
    case "unsaved":
      return (
        <p className="pillx red" role="status" title={status.reason}>
          <Icon name="alert" small />
          Couldn’t save on this device
          <span className="sr-only"> {status.reason}</span>
        </p>
      );
    case "memory":
      return <p className="pillx" role="status">Not saved on this device</p>;
    case "error":
      return (
        <>
          <span className="st err" role="status">
            <Icon name="alert" small />
            Couldn’t sync
          </span>
          <button type="button" className="ghost sm" disabled={disabled} onClick={disabled ? undefined : onRetry}>
            Retry
          </button>
        </>
      );
  }
}

/** Storage trouble comes first: when changes are not safe on this device, no other state is worth showing. */
export function withPersistence(status: SyncStatus, persistence: { status: string; reason?: string }): SyncStatus {
  if (persistence.status === "failed") return { kind: "unsaved", reason: persistence.reason ?? "" };
  if (persistence.status === "memory") return { kind: "memory" };
  return status;
}

/** Derives the sync status from the connection and the active sync controller. */
export function useSyncStatus(pending = 0, sync: SyncState | null = null, syncNow?: () => void): { status: SyncStatus; retry: () => void } {
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const syncing = sync !== null && sync.phase !== "off";
  const retry = useCallback(() => syncNow?.(), [syncNow]);

  // Nothing syncs without an account, so a planner on this device alone never asks the engine anything and never reports a sync error
  // ("Use without an account keeps everything on this device", docs/architecture.md): it reads "On this device", or "Offline" when the browser is.
  let status: SyncStatus;
  if (syncing && sync) {
    if (sync.phase === "offline" || !online) status = { kind: "offline", waiting: pending, lastSynced: sync.lastSyncedAt };
    else if (sync.phase === "error") status = { kind: "error" };
    else if (sync.phase === "syncing" || sync.lastSyncedAt === null) status = { kind: "syncing" };
    else status = { kind: "synced", devices: sync.devices };
  } else if (!online) status = { kind: "offline", waiting: pending };
  else status = { kind: "local" };
  return { status, retry };
}
