import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { hasMacShortcuts } from "../../state/shortcuts";
import { useOwnerAccount } from "../../state/store";
import { consumeSettingsTarget, peekSettingsTarget, subscribeSettingsTarget } from "../../state/settingsTarget";
import { Icon } from "../../ui/primitives/Icon";
import type { IconName } from "../../ui/primitives/icons";

export const SETTINGS_CATEGORIES = ["Account", "Planning", "Assistant", "Shortcuts", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy"] as const;
export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number];
export const SETTINGS_ICONS: Record<SettingsCategory, IconName> = {
  Account: "user", Planning: "clock", Assistant: "chat", Shortcuts: "keyboard", Notifications: "bell", "Connected apps": "link", Calendars: "cal", Tags: "tag", Privacy: "shield",
};

export const filterCategories = (find: string): SettingsCategory[] =>
  SETTINGS_CATEGORIES.filter((category) => (category !== "Shortcuts" || hasMacShortcuts()) && category.toLowerCase().includes(find.trim().toLowerCase()));

function openingCategory(target: ReturnType<typeof peekSettingsTarget>): SettingsCategory {
  return filterCategories("").find((category) => category === target.category) ?? "Planning";
}

interface SettingsNavState {
  category: SettingsCategory;
  setCategory: (category: SettingsCategory) => void;
  inSidebar: boolean;
  wanted: ReturnType<typeof peekSettingsTarget>;
}

const SettingsNavContext = createContext<SettingsNavState | null>(null);

/** The shell owns the selection across pin and width changes. Keep the observed request
 * after consumption so the lazy page also knows which category opened this visit. */
export function SettingsNavProvider({ active, inSidebar, children }: { active: boolean; inSidebar: boolean; children: ReactNode }) {
  const request = useSyncExternalStore(subscribeSettingsTarget, peekSettingsTarget);
  const [wanted, setWanted] = useState(request);
  const [category, setCategory] = useState<SettingsCategory>(() => active ? openingCategory(request) : "Planning");
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) setWasActive(active);
  if (active && (!wasActive || (request.category && request !== wanted))) {
    setWanted(request);
    setCategory(openingCategory(request));
  }
  useEffect(() => { if (active) consumeSettingsTarget(wanted); }, [active, wanted]);
  return <SettingsNavContext.Provider value={{ category, setCategory, inSidebar, wanted }}>{children}</SettingsNavContext.Provider>;
}

export function useSettingsNav(): SettingsNavState {
  const shared = useContext(SettingsNavContext);
  const [wanted] = useState(peekSettingsTarget);
  const [category, setCategory] = useState<SettingsCategory>(() => openingCategory(wanted));
  useEffect(() => { if (!shared) consumeSettingsTarget(wanted); }, [shared, wanted]);
  const nav = shared ?? { category, setCategory, inSidebar: false, wanted };
  // The desktop owner keeps account management in its own window.
  const openOwnerAccount = useOwnerAccount();
  return openOwnerAccount ? { ...nav, setCategory: (name) => name === "Account" ? openOwnerAccount() : nav.setCategory(name) } : nav;
}

/** Planner Designs settings-in-sidebar: replaces the desktop sidebar while keeping the top tabs available. */
export function SettingsSidebar({ collapsed, onBack }: { collapsed: boolean; onBack: () => void }) {
  const { category, setCategory, wanted } = useSettingsNav();
  const [find, setFind] = useState("");
  const [handled, setHandled] = useState(wanted);
  if (wanted !== handled) {
    setHandled(wanted);
    setFind("");
  }
  return (
    <nav id="settings-navigation" aria-label="Settings" className="settings-nav">
      <button type="button" className="nav back" aria-label="Back to the main navigation" onClick={onBack}>
        <Icon name="left" />
        <span className="side-label">Settings</span>
      </button>
      <label className="search">
        <Icon name="search" small />
        <input placeholder="Find a setting" aria-label="Find a setting" value={find} onChange={(event) => setFind(event.target.value)} />
      </label>
      {/* The rail has no search field, so it cannot be filtered: nothing there could clear it. */}
      {filterCategories(collapsed ? "" : find).map((name) => (
        <button key={name} type="button" className={name === category ? "nav on" : "nav"} aria-label={name} aria-current={name === category ? "true" : undefined} onClick={() => setCategory(name)}>
          <Icon name={SETTINGS_ICONS[name]} />
          <span className="side-label">{name}</span>
        </button>
      ))}
    </nav>
  );
}
