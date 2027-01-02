import { useAssistantIdentity } from "../../state/assistantIdentity";
import { Face } from "../../ui/product/Face";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { hasMacShortcuts } from "../../state/shortcuts";
import { consumeSettingsTarget, peekSettingsTarget, subscribeSettingsTarget } from "../../state/settingsTarget";
import { Icon } from "../../ui/primitives/Icon";
import type { IconName } from "../../ui/primitives/icons";

export const SETTINGS_CATEGORIES = ["Account", "Planning", "Assistant", "Shortcuts", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy"] as const;
export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number];
const SETTINGS_ICONS: Record<Exclude<SettingsCategory, "Assistant">, IconName> = {
  Account: "user", Planning: "clock", Shortcuts: "keyboard", Notifications: "bell", "Connected apps": "link", Calendars: "cal", Tags: "tag", Privacy: "shield",
};

function available(category: SettingsCategory) {
  return category !== "Shortcuts" || hasMacShortcuts();
}

export function useCategories(find: string) {
  const assistant = useAssistantIdentity();
  const label = (id: SettingsCategory) => id === "Assistant" ? assistant.name : id;
  const query = find.trim().toLowerCase();
  const shown = SETTINGS_CATEGORIES.filter(id => available(id) &&
    (id.toLowerCase().includes(query) || label(id).toLowerCase().includes(query)));
  const icon = (id: SettingsCategory, small = false) => id === "Assistant"
    ? <Face {...assistant} /> : <Icon name={SETTINGS_ICONS[id]} small={small} />;
  const title = (id: SettingsCategory) => id === "Assistant"
    ? <>{icon(id)}<span className="ap-name">{label(id)}</span></> : id;
  return { shown, label, icon, title };
}

function openingCategory(target: ReturnType<typeof peekSettingsTarget>): SettingsCategory {
  return SETTINGS_CATEGORIES.find((category) => available(category) && category === target.category) ?? "Planning";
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
  return shared ?? { category, setCategory, inSidebar: false, wanted };
}

/** Planner Designs settings-in-sidebar: replaces the desktop sidebar while keeping the top tabs available. */
export function SettingsSidebar({ collapsed, onBack }: { collapsed: boolean; onBack: () => void }) {
  const { category, setCategory, wanted } = useSettingsNav();
  const [find, setFind] = useState("");
  const { shown, label, icon } = useCategories(collapsed ? "" : find);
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
      {shown.map((name) => (
        <button key={name} type="button" className={name === category ? "nav on" : "nav"} aria-label={label(name)} aria-current={name === category ? "true" : undefined} onClick={() => setCategory(name)}>
          {icon(name)}
          <span className="side-label ap-name">{label(name)}</span>
        </button>
      ))}
    </nav>
  );
}
