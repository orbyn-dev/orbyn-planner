import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { SyncStatus } from "../features/sync";
import { initialsOf } from "../lib/initials";
import { isDesktop } from "../lib/platform";
import { hasMacShortcuts, shortcutText, useShortcuts } from "../state/shortcuts";
import { shortcutHint } from "../lib/shortcuts";
import { setSettingsTarget } from "../state/settingsTarget";
import { Icon } from "../ui/primitives/Icon";
import { usePopover } from "../ui/primitives/usePopover";
import { chooseTheme, currentChoice, setDarkTheme, subscribeTheme, type ThemeChoice } from "../ui/theme";
import type { ShellChromeSnapshot } from "./shellChrome";

const THEMES: readonly [ThemeChoice, string][] = [["system", "System"], ["light", "Light"], ["dark", "Dark"], ["dim", "Dim"]];

function syncWords(status: SyncStatus, signedIn: boolean): string {
  switch (status.kind) {
    case "synced": return `Synced · ${status.devices === 1 ? "this device" : `${status.devices} devices`}`;
    case "local": return signedIn ? "On this device" : "On this device only";
    case "syncing": return "Syncing";
    case "offline": return "Offline";
    case "error": return "Couldn’t sync";
    case "unsaved": return "Couldn’t save on this device";
    case "memory": return "Not saved on this device";
  }
}

function ThemePicker() {
  const choice = useSyncExternalStore(subscribeTheme, currentChoice);
  const pick = (next: ThemeChoice) => {
    // System follows the dark theme picked last, as Settings does.
    if (next === "dark" || next === "dim") setDarkTheme(next);
    chooseTheme(next);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const at = (THEMES.findIndex(([value]) => value === choice) + step + THEMES.length) % THEMES.length;
    pick(THEMES[at]![0]);
    e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")[at]?.focus();
  };
  return (
    <div className="pm-theme">
      <span aria-hidden="true">Theme</span>
      <div role="radiogroup" aria-label="Theme" className="pm-seg" onKeyDown={onKey}>
        {THEMES.map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={choice === value} tabIndex={choice === value ? 0 : -1} onClick={() => pick(value)}>{label}</button>
        ))}
      </div>
    </div>
  );
}

/** Who is using this planner, how it syncs, the theme, Settings and, in the Windows app, Quit. */
export function ProfileMenu({ chrome, disabled = false, onQuit }: { chrome: ShellChromeSnapshot; disabled?: boolean; onQuit?: () => void }) {
  const shortcuts = useShortcuts();
  const settings = hasMacShortcuts() ? shortcutText("settings", shortcuts) : isDesktop() ? shortcutHint(",") : null;
  const [wanted, setOpen] = useState(false);
  const open = wanted && !disabled;
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = usePopover(open, () => setOpen(false), anchor);
  useEffect(() => {
    if (open) pop.current?.focus();
  }, [open, pop]);

  const { account, sync } = chrome;
  const name = account ? account.name || account.email : "Local workspace";
  const avatar = (
    <span className={account ? "pm-av" : "pm-av local"} aria-hidden="true">{account ? initialsOf(account.name, account.email) : <Icon name="laptop" />}</span>
  );
  const run = (act: () => void) => () => { setOpen(false); act(); };
  const openAccount = () => { setSettingsTarget("Account"); chrome.navigate("/settings"); };

  return (
    <div className="pm-wrap">
      <button ref={anchor} type="button" className="shell-profile" aria-label={`Profile, ${name}`} aria-haspopup="dialog" aria-expanded={open} title={name} disabled={disabled} onClick={() => setOpen(!open)}>
        {avatar}
        <span className="lbl">{account ? account.name?.split(/\s+/)[0] || account.email.split("@")[0] : "Local"}</span>
        <Icon name="down" small />
      </button>
      {open && (
        <div
          ref={pop}
          className="card popover pm-pop"
          role="dialog"
          aria-label="Profile"
          tabIndex={-1}
          onBlur={(e) => {
            // Tabbing out closes it; a press on an empty part of the menu moves focus nowhere and keeps it open.
            const to = e.relatedTarget as Node | null;
            if (to && !e.currentTarget.contains(to) && !anchor.current?.contains(to)) setOpen(false);
          }}
        >
          <div className="pm-who">
            {avatar}
            <span className="pm-two"><b>{name}</b><span>{syncWords(sync.status, account !== null)}</span></span>
          </div>
          {account ? (
            <button type="button" className="mi" onClick={run(openAccount)}><Icon name="user" /><span className="what">Account</span></button>
          ) : chrome.signIn && (
            <button type="button" className="mi" onClick={run(chrome.signIn)}><Icon name="user" /><span className="what">Sign in</span></button>
          )}
          <hr className="msep" />
          <ThemePicker />
          <button type="button" className="mi" onClick={run(() => chrome.navigate("/settings"))}>
            <Icon name="gear" /><span className="what">Settings</span>
            {settings && <kbd className="k">{settings}</kbd>}
          </button>
          {onQuit && (
            <>
              <hr className="msep" />
              <button type="button" className="mi" onClick={run(onQuit)}><Icon name="x" /><span className="what">Quit Planner</span></button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
