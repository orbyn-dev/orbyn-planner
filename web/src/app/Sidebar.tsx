import { useAssistantIdentity } from "../state/assistantIdentity";
import { dueCount } from "../features/tasks";
import { useNow } from "../state/clock";
import { usePrefs } from "../state/prefs";
import { useRouter } from "../state/router";
import { ShellTabs } from "./ShellBar";
import { useShellMenu } from "./shellMenus";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SettingsSidebar } from "../features/settings";
import { browserStorage } from "../lib/browserStorage";
import { isDesktop } from "../lib/platform";
import { hasMacShortcuts, shortcutText, useShortcuts } from "../state/shortcuts";
import { ariaShortcut, shortcutTitle, shortcutHint } from "../lib/shortcuts";
import { usePlannerSelector } from "../state/store";
import { PHONE_MAX_PX } from "../styles/tokens";
import { Icon } from "../ui/primitives/Icon";
import { SidebarRail } from "../ui/product/SidebarRail";
import { useUi } from "../ui/product/UiProvider";
import { LISTS, SETTINGS } from "./nav";
import { NavLink } from "./NavLink";
import { registerSidebarControls } from "./sidebarControls";
import { SideCalendars, SideLists, SideMonth } from "./SidebarSections";

const SIDEBAR_KEY = "orbyn-planner.sidebar";

function readSidebarPinned(): boolean {
  try {
    const saved = browserStorage.get(SIDEBAR_KEY);
    return saved === null ? browserStorage.get("orbyn-planner.sidebar-hidden") !== "1" : saved !== "collapsed";
  }
  catch { return true; }
}

function SidebarPages() {
  const { prefs: { sidebarPages } } = usePrefs();
  const { path, navigate } = useRouter();
  const now = useNow();
  const due = usePlannerSelector((state) => sidebarPages.includes("/tasks") ? dueCount(state.tasks, now) : 0);
  const assistant = useAssistantIdentity();
  return <ShellTabs sidebar chrome={{ assistant, path, navigate, due, sidebarPages }} />;
}

/**
 * The desktop sidebar: New task, the pages the person keeps here, the month, lists and calendars, and Settings at the foot.
 * Collapsed, it is a 48 px rail with New task, the same pages, Lists and Settings.
 */
export function Sidebar({ width, onWidthChange, setup, onSettingsBack }: { onSettingsBack?: () => void; width: number; onWidthChange: (width: number) => void; /** First run is on the page: there is nothing to add to yet. */ setup: boolean }) {
  const menu = useShellMenu();
  const ui = useUi();
  const shortcuts = useShortcuts();
  const hint = hasMacShortcuts() ? shortcutText("new-task", shortcuts) : isDesktop() ? shortcutHint("N") : null;
  const keys = hasMacShortcuts() ? ariaShortcut(shortcuts["new-task"]) : isDesktop() ? "Control+N Meta+N" : undefined;
  const ready = usePlannerSelector((state) => state.ready);
  const [pinned, setPinned] = useState(readSidebarPinned);
  const pinnedRef = useRef(pinned);
  const registration = useRef<ReturnType<typeof registerSidebarControls> | null>(null);
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia(`(max-width: ${PHONE_MAX_PX}px)`).matches);

  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(`(max-width: ${PHONE_MAX_PX}px)`);
    const onChange = () => setPhone(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const changePinned = useCallback(() => {
    const next = !pinnedRef.current;
    pinnedRef.current = next;
    setPinned(next);
    try { browserStorage.set(SIDEBAR_KEY, next ? "expanded" : "collapsed"); } catch { /* Preference remains in memory. */ }
  }, []);

  const currentSnapshot = useRef({ pinned, expanded: pinned, toggle: changePinned });
  useLayoutEffect(() => {
    currentSnapshot.current = { pinned, expanded: pinned, toggle: changePinned };
  }, [pinned, changePinned]);

  useLayoutEffect(() => {
    if (phone) return;
    const entry = registerSidebarControls(currentSnapshot.current);
    registration.current = entry;
    return () => {
      entry.unregister();
      if (registration.current === entry) registration.current = null;
    };
  }, [phone, changePinned]);

  useLayoutEffect(() => {
    registration.current?.update({ pinned, expanded: pinned, toggle: changePinned });
  }, [pinned, changePinned]);

  return (
    <aside className="side" data-pinned={pinned} data-expanded={pinned}>
      <SidebarRail width={width} onChange={onWidthChange} hidden={phone || !pinned} />
      {onSettingsBack ? <SettingsSidebar collapsed={!pinned} onBack={onSettingsBack} /> : <>
      {!phone && (
        <>
          <button {...menu("New task", "new")} type="button" className="btn side-new" aria-label="New task" aria-keyshortcuts={keys} title={shortcutTitle("New task", hint)} disabled={!ready || setup} onClick={() => ui.openNewTask()}>
            <Icon name="plus" />
            <span className="side-label">New task</span>
            {hint && <kbd className="side-label">{hint}</kbd>}
          </button>
          <SidebarPages />
          {pinned ? <div className="side-scroll"><SideMonth /><SideLists /><SideCalendars /></div> : <NavLink item={LISTS} contextMenu="lists" collapsed />}
        </>
      )}
      <div className="sb-foot"><NavLink item={SETTINGS} contextMenu={phone ? undefined : "settings"} collapsed={!pinned} /></div>
      </>}
    </aside>
  );
}
