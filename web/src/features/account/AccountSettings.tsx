import { useSyncState } from "../../state/sync";
import { useEffect, useState, useSyncExternalStore } from "react";
import { authCryptoAvailable, SIGN_IN_UNAVAILABLE } from "../../core/account/authCrypto";
import { configuredEngine } from "../../lib/engine";
import { accountHost, accountPageUrl } from "../../lib/site";
import { cryptoLoad } from "../../state/crypto";
import { CryptoProblem } from "./CryptoProblem";
import { SyncSettings } from "../sync";
import { Icon } from "../../ui/primitives/Icon";
import { Modal } from "../../ui/primitives/Modal";
import type { Device } from "../../generated/Device";
import { useAuth } from "../../state/account";
import { verifiedDevices } from "../../state/services/flows";
import { signedOutEverywhere, useSignedOutEverywhere } from "../../state/signedOutEverywhere";

export const PLATFORMS: Record<Device["platform"], string> = { web: "Web", ios: "iPhone or iPad", android: "Android", macos: "Mac", windows: "Windows", linux: "Linux" };

export function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "418207" as "418 207", the way it is read out. */
export const groupCode = (code: string) => (code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code);

/** Known from the last pass: with one trusted device, nothing else holds the keys of what only it can open. */
export function OnlyDeviceNote() {
  const sync = useSyncState();
  if (!sync || sync.phase === "off" || sync.devices > 1) return null;
  return <p className="err" role="alert">This is your only trusted device. Removing its planner here can’t be undone: lists only this device can open will be lost.</p>;
}

/** Signing out asks what to do with this account's planner on this browser. Remove is the default. */
function SignOutDialog({ onClose }: { onClose: () => void }) {
  const auth = useAuth()!;
  const go = (removePlanner: boolean) => {
    onClose();
    void auth.signOut({ removePlanner, keepDevice: !removePlanner });
  };
  return (
    <Modal label="Sign out" className="sign-out-dialog" onClose={onClose}>
      <b className="card-title">Sign out</b>
      <p>Remove this account’s planner from this browser?</p>
      <p className="t3 small">Remove deletes its lists, tasks and any changes not yet sent from this browser; your other devices keep theirs. Keep leaves them here, and they open again only when this same account signs in. It stays on this browser unencrypted.</p>
      <OnlyDeviceNote />
      <div className="dialog-actions">
        <button type="button" className="ghost" data-autofocus onClick={onClose}>Cancel</button>
        <button type="button" className="ghost" onClick={() => go(false)}>Keep on this browser</button>
        <button type="button" className="danger" onClick={() => go(true)}>Remove</button>
      </div>
    </Modal>
  );
}

/** The steps of adding a device, which approving from a tab that can't keep its keys shows. */
export function AddDeviceSteps() {
  return (
    <ol className="steps">
      <li>On the new device, open Orbyn Planner and sign in with your email and password.</li>
      <li>In Orbyn Account, open Devices. Choose Approve for a pending device or Connect encrypted data for a signed-in device.</li>
      <li>Both devices show the same 6 digits. If they match, choose They match on each.</li>
    </ol>
  );
}

function EngineNotice() {
  const { services } = useAuth()!;
  const message = useSyncExternalStore(services.engine.notice.subscribe, services.engine.notice.get);
  // Read the store when this screen opens: the notice shows after a reload and for what another tab quarantined.
  useEffect(() => {
    void services.engine.notice.refresh();
  }, [services]);
  if (!message) return null;
  return (
    <div className="card" role="status" style={{ gap: "var(--sp-6)" }}>
      <span className="t3">{message}</span>
      <button type="button" className="ghost" onClick={() => services.engine.notice.clear()}>Dismiss</button>
    </div>
  );
}

function SignedInAccount() {
  const auth = useAuth()!;
  useEffect(() => signedOutEverywhere.set(false), []);
  const { session, services } = auth;
  const sync = useSyncState();
  const [trustedCount, setTrustedCount] = useState<number | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let live = true;
    void services.api.devices().then(
      (list) => {
        if (!live) return;
        setTrustedCount(list.devices.filter((d) => d.state === "trusted").length);
        if (session) void verifiedDevices(services, session, list).catch(() => undefined);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [services, session]);

  const host = accountHost();
  const thisDeviceLine =
    !sync || sync.phase === "off"
      ? "Local planner copy stays on this device."
      : sync.phase === "syncing"
        ? "Syncing… · local planner copy stays on this device."
        : sync.phase === "offline"
          ? "Offline · local planner copy stays on this device."
          : sync.phase === "error"
            ? `${sync.error ?? "Couldn’t sync."} Local planner copy stays on this device.`
            : "Synced now · local planner copy stays on this device.";
  const deviceSummary =
    trustedCount !== null
      ? `${trustedCount} trusted ${trustedCount === 1 ? "device" : "devices"} across Orbyn`
      : "Trusted devices across Orbyn";

  return (
    <>
      <EngineNotice />
      <div className="card" style={{ gap: 0, padding: "0 var(--sp-14)" }}>
        {session?.name && (
          <div className="kv" style={{ height: "var(--sp-44)", borderBottom: "var(--bw) solid var(--line)" }}>
            <span>Name</span>
            <b>{session.name}</b>
          </div>
        )}
        <div className="kv" style={{ height: "var(--sp-44)", borderBottom: "var(--bw) solid var(--line)" }}>
          <span>Email</span>
          <b>{session?.email}</b>
        </div>
        <div className="kv" style={{ height: "auto", minHeight: "var(--sp-52)", padding: "var(--sp-6) 0" }}>
          <span>
            This device
            <small className="t3" style={{ display: "block", fontSize: "var(--fs-11-5)", marginTop: "var(--sp-2)" }}>
              {thisDeviceLine}
            </small>
          </span>
          <b>
            <button type="button" className="ghost sm" onClick={() => setSigningOut(true)}>Sign out</button>
          </b>
        </div>
      </div>

      <div className="bh"><b>Orbyn Account</b><span>{host}</span></div>
      <div className="card" style={{ gap: 0, padding: "0 var(--sp-14)" }}>
        <div className="kv" style={{ height: "auto", minHeight: "var(--sp-52)", padding: "var(--sp-6) 0", borderBottom: "var(--bw) solid var(--line)" }}>
          <span>
            Devices
            <small className="t3" style={{ display: "block", fontSize: "var(--fs-11-5)", marginTop: "var(--sp-2)" }}>
              {deviceSummary}
            </small>
          </span>
          <b>
            <a href={accountPageUrl("/devices")} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "none" }}>
              Manage in Orbyn Account ↗
            </a>
          </b>
        </div>
        <div className="kv" style={{ height: "auto", minHeight: "var(--sp-52)", padding: "var(--sp-6) 0" }}>
          <span>
            Two-factor authentication
            <small className="t3" style={{ display: "block", fontSize: "var(--fs-11-5)", marginTop: "var(--sp-2)" }}>
              Authenticator app, passkeys and recovery codes
            </small>
          </span>
          <b>
            <a href={accountPageUrl("/protection/two-factor")} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "none" }}>
              Manage in Orbyn Account ↗
            </a>
          </b>
        </div>
      </div>
      <p className="t3" style={{ fontSize: "var(--fs-12)", margin: 0, lineHeight: 1.5 }}>
        Orbyn Account handles sign-in (
        <a href={accountPageUrl("/sign-in")} target="_blank" rel="noopener noreferrer" style={{ color: "var(--t2)", textDecoration: "none" }}>
          {host}/sign-in ↗
        </a>
        ) and creating an account (
        <a href={accountPageUrl("/sign-up")} target="_blank" rel="noopener noreferrer" style={{ color: "var(--t2)", textDecoration: "none" }}>
          {host}/sign-up ↗
        </a>
        ).
      </p>

      <SyncSettings />
      {signingOut && <SignOutDialog onClose={() => setSigningOut(false)} />}
    </>
  );
}

/** Settings · Account: local profile and session in-app, with account-wide device and security handoff to account.orbyn.dev. */
export function AccountSettings() {
  const auth = useAuth();
  const endedEverywhere = useSignedOutEverywhere();
  if (!auth) return <p className="quiet">Accounts aren’t part of this build.</p>;
  if (auth.status === "signedIn") return <SignedInAccount />;
  return (
    <>
      {endedEverywhere && (
        <div className="card" role="status" style={{ gap: "var(--sp-6)" }}>
          <b style={{ fontWeight: "var(--fw-medium)" }}><Icon name="ok" small /> Signed out everywhere.</b>
          <span className="t3">Every session of your account ended, this one too. Your tasks, lists and calendars are still on this device. This device stays in your device list until someone removes it from another device.</span>
          <span><button type="button" className="ghost sm" onClick={() => signedOutEverywhere.set(false)}>Dismiss</button></span>
        </div>
      )}
      <div className="card" style={{ gap: "var(--sp-6)" }}>
        <b style={{ fontWeight: "var(--fw-medium)" }}>This device only</b>
        <span className="t3">Your planner is saved on this device. An account keeps it on your other devices too.</span>
        {!authCryptoAvailable() && !configuredEngine() && cryptoLoad.get() !== "failed" && <span className="t3 small">{SIGN_IN_UNAVAILABLE}.</span>}
        <CryptoProblem />
      </div>
      <div className="account-actions">
        <button type="button" className="ghost" onClick={() => auth.openAuth("signup")}>Create an account</button>
        <button type="button" className="btn" onClick={() => auth.openAuth("signin")}>Sign in</button>
      </div>
    </>
  );
}
