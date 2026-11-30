import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { consumeSettingsTarget, peekSettingsTarget } from "../../state/settingsTarget";
import { PHONE_MAX_PX } from "../../styles/tokens";
import { Icon } from "../../ui/primitives/Icon";
import type { IconName } from "../../ui/primitives/icons";

export const SETTINGS_CATEGORIES = ["Account", "Planning", "Notifications", "Connected apps", "Calendars", "Tags", "Privacy"] as const;
export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number];
export const SETTINGS_ICONS: Record<SettingsCategory, IconName> = {
  Account: "user", Planning: "clock", Notifications: "bell", "Connected apps": "link", Calendars: "cal", Tags: "hash", Privacy: "shield",
};

export const filterCategories = (find: string): SettingsCategory[] =>
  SETTINGS_CATEGORIES.filter((category) => category.toLowerCase().includes(find.trim().toLowerCase()));

function openingCategory(target: ReturnType<typeof peekSettingsTarget>): SettingsCategory {
  return SETTINGS_CATEGORIES.find((category) => category === target.category) ?? "Planning";
}

interface SettingsNavState {
  category: SettingsCategory;
  setCategory: (category: SettingsCategory) => void;
  inSidebar: boolean;
}

const SettingsNavContext = createContext<SettingsNavState | null>(null);

/** The shell keeps the category through sidebar pin/peek changes; each new visit consumes its requested category once. */
export function SettingsNavProvider({ active, inSidebar, children }: { active: boolean; inSidebar: boolean; children: ReactNode }) {
  const [wanted, setWanted] = useState(peekSettingsTarget);
  const [category, setCategory] = useState<SettingsCategory>(() => active ? openingCategory(wanted) : "Planning");
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) {
      const next = peekSettingsTarget();
      setWanted(next);
      setCategory(openingCategory(next));
    }
  }
  useEffect(() => { if (active) consumeSettingsTarget(wanted); }, [active, wanted]);
  return <SettingsNavContext.Provider value={{ category, setCategory, inSidebar }}>{children}</SettingsNavContext.Provider>;
}

export function useSettingsNav(): SettingsNavState {
  const shared = useContext(SettingsNavContext);
  const [wanted] = useState(peekSettingsTarget);
  const [category, setCategory] = useState<SettingsCategory>(() => shared ? "Planning" : openingCategory(wanted));
  useEffect(() => { if (!shared) consumeSettingsTarget(wanted); }, [shared, wanted]);
  return shared ?? { category, setCategory, inSidebar: false };
}

/** Uses the original shell's phone breakpoint, where the sidebar is hidden. */
export function usePhoneLayout(): boolean {
  const query = `(max-width: ${PHONE_MAX_PX}px)`;
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    const onChange = () => setPhone(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);
  return phone;
}

/** Planner Designs settings-in-sidebar: replaces only the original sidebar's search and Primary navigation. */
export function SettingsSidebar({ onBack }: { onBack: () => void }) {
  const { category, setCategory } = useSettingsNav();
  const [find, setFind] = useState("");
  return (
    <nav id="primary-navigation" aria-label="Settings" className="primary settings-nav">
      <button type="button" className="nav back" aria-label="Back to the main navigation" onClick={onBack}>
        <Icon name="left" />
        <span className="side-label">Settings</span>
      </button>
      <label className="search">
        <Icon name="search" small />
        <input placeholder="Find a setting" aria-label="Find a setting" value={find} onChange={(event) => setFind(event.target.value)} />
      </label>
      {filterCategories(find).map((name) => (
        <button key={name} type="button" className={name === category ? "nav on" : "nav"} aria-label={name} aria-current={name === category ? "true" : undefined} onClick={() => setCategory(name)}>
          <Icon name={SETTINGS_ICONS[name]} />
          <span className="side-label">{name}</span>
        </button>
      ))}
    </nav>
  );
}
