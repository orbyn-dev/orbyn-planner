import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../ui/primitives/Icon";
import { Portal } from "../ui/primitives/Portal";
import { useDialog } from "../ui/primitives/useDialog";
import { DayPanel, EventPanel, NewEventDialog } from "../features/calendar";
import { AuthGate, DeletionBanner, DeviceDataOffer, MemoryOnlyGuard } from "../features/account";
import { NotificationsProvider, useUnreadNotifications } from "../state/notifications";
import { dueCount, NewTaskDialog, TaskPanel } from "../features/tasks";
import { loadSettingsPage, SettingsNavProvider, SettingsSidebar } from "../features/settings";
import { FirstRun, useFirstRun } from "../features/firstRun";
import { SearchDialog } from "../features/search";
import { initialViewFor, memoryPlannerFor, plannerFor } from "../data/local/planners";
import { StoreProvider, usePlannerSelector } from "../state/store";
import type { PlannerState, PlannerStore } from "../core/planner/types";
import { Toast } from "../ui/primitives/Toast";
import { useNow } from "../state/clock";
import { SyncProvider } from "../state/sync";
import { useExternalLinks } from "../lib/links";
import { UiProvider, useUi } from "../ui/product/UiProvider";
import { AuthProvider, useAuth } from "../state/account";
import type { AuthServices } from "../state/services/auth";
import { PrefsProvider } from "../state/prefs";
import { useReminders } from "../state/reminders";
import { useSubscriptionRefresh } from "../state/subscriptions";
import { TodayPage } from "../features/today";
import { PHONE_MAX_PX } from "../styles/tokens";
import { browserStorage } from "../lib/browserStorage";
import { initialsOf } from "../lib/initials";
import { getSidebarSnapshot, registerSidebarControls, subscribeSidebar } from "./sidebarControls";
import { NAV, PHONE_MENU, SETTINGS, TABS, type NavItem } from "./nav";
import { SyncLine, useSyncStatus, withPersistence, type WaitingChange } from "../features/sync";
import { useSyncController, useSyncState } from "../state/sync";
import { Link, RouterProvider, useRouter } from "../state/router";
import { registerShellNavigation } from "./desktopShell";
import { TopBar } from "../ui/product/TopBar";
import { PageActionButton, PageActionContext, type PageAction } from "../ui/product/PageAction";
import { registerShellChrome } from "./shellChrome";
import { SidebarRail } from "../ui/product/SidebarRail";
import { useSidebarWidth } from "../ui/product/sidebarWidth";
import { PHONE_QUERY, useMediaQuery } from "../ui/primitives/useMediaQuery";
import { isMacShell } from "./titlebar";
import { endBoot } from "./bootSplash";
import { ContentWidthContext, useContentWidth, useSheetOverlay } from "../lib/contentWidth";

import { LazyRoute } from "./LazyRoute";

// App deep-imports are allowed for lazy route boundaries (web/src/README.md).
const loadTasks = () => import("../features/tasks/TasksPage").then((m) => ({ default: m.TasksPage }));
const loadCalendar = () => import("../features/calendar/CalendarPage").then((m) => ({ default: m.CalendarPage }));
const loadLists = () => import("../features/lists/ListsPage").then((m) => ({ default: m.ListsPage }));
const loadProjects = () => import("../features/projects/ProjectsPage").then((m) => ({ default: m.ProjectsPage }));
const loadProject = () => import("../features/projects/ProjectPage").then((m) => ({ default: m.ProjectPage }));
const loadNotifications = () => import("../features/notifications/NotificationsPage").then((m) => ({ default: m.NotificationsPage }));
const loadSettings = () => loadSettingsPage().then((m) => ({ default: m.SettingsPage }));
const loadCompleted = () => import("../features/tasks/CompletedPage").then((m) => ({ default: m.CompletedPage }));

const PAGES: Record<string, () => ReactNode> = {
  "/today": () => <TodayPage />,
  "/tasks": () => <LazyRoute key="loadTasks" load={loadTasks} pageProps={{}} />,
  "/calendar": () => <LazyRoute key="loadCalendar" load={loadCalendar} pageProps={{}} />,
  "/lists": () => <LazyRoute key="loadLists" load={loadLists} pageProps={{}} />,
  "/projects": () => <LazyRoute key="loadProjects" load={loadProjects} pageProps={{}} />,
  "/notifications": () => <LazyRoute key="loadNotifications" load={loadNotifications} pageProps={{}} />,
  "/settings": () => <LazyRoute key="loadSettings" load={loadSettings} pageProps={{}} />,
  "/completed": () => <LazyRoute key="loadCompleted" load={loadCompleted} pageProps={{}} />,
};

function NavLink({ item, className = "nav", onNavigate, badge, amberBadge = false, collapsed = false }: { item: NavItem; className?: string; onNavigate?: () => void; badge?: string; amberBadge?: boolean; collapsed?: boolean }) {
  const unread = item.path === "/notifications";
  const name = badge ? `${item.label}, ${badge}${unread ? " unread" : ""}` : item.label;
  return (
    <Link to={item.path} className={className} onClick={onNavigate} data-badge={badge ? "true" : undefined} data-due={amberBadge && badge ? "true" : undefined} data-count={!amberBadge && badge ? badge : undefined} title={collapsed ? name : undefined} aria-label={name}>
      <Icon name={item.icon} />
      <span className="lbl side-label">{item.label}</span>
      {badge && <span className={amberBadge ? "n amber side-label" : "n side-label"}>{badge}</span>}
    </Link>
  );
}

/** Owned by the shell because Settings replaces the sidebar's QuickFind. */
function useSearchShortcut() {
  const { searchOpen, openSearch, closeSearch } = useUi();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (searchOpen) closeSearch();
        else openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searchOpen, openSearch, closeSearch]);
}

function QuickFind({ collapsed = false }: { collapsed?: boolean }) {
  const { openSearch } = useUi();
  const searchHint = /Mac/i.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl+K";
  return (
    <button type="button" className="search" onClick={openSearch} aria-keyshortcuts="Control+K Meta+K" aria-label="Search or add" title={collapsed ? `Search or add (${searchHint})` : undefined}>
      <Icon name="search" small />
      <span>Search or add</span>
      <kbd>{searchHint}</kbd>
    </button>
  );
}

/** The phone menu (p-phone-menu): Notifications with its unread count, Projects and Settings, then who is signed in and the sync state. */
function PhoneMenu({ onClose, unread }: { onClose: () => void; unread: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, onClose);
  const auth = useAuth();
  const session = auth?.session ?? null;
  const pending = usePlannerSelector((state) => state.outbox.length);
  const persistence = usePlannerSelector((state) => state.persistence);
  const sync = useSyncState();
  const controller = useSyncController();
  const syncNow = useCallback(() => controller?.syncNow(), [controller]);
  const { status, retry } = useSyncStatus(pending, sync, syncNow);
  return (
    <Portal>
      <button type="button" className="more-backdrop" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <div ref={ref} className="more-sheet" role="dialog" aria-modal="true" aria-label="Menu" tabIndex={-1}>
        <span className="grab" aria-hidden="true" />
        {PHONE_MENU.map((item) => (
          <NavLink key={item.path} item={item} onNavigate={onClose} badge={item.path === "/notifications" && unread > 0 ? String(unread) : undefined} />
        ))}
        {auth && !session && (
          <>
            <hr className="msep" />
            <div className="menu-account">
              <span className="avatar" aria-hidden="true">{initialsOf(undefined, undefined)}</span>
              <span className="what">This device only</span>
              <button type="button" className="link-btn" onClick={() => { onClose(); auth.openAuth("signin"); }}>Sign in</button>
            </div>
          </>
        )}
        {session && (
          <>
            <hr className="msep" />
            <div className="menu-account">
              <span className="avatar" aria-hidden="true">{initialsOf(session.name, session.email)}</span>
              <span className="what">{session.name || session.email}</span>
              <SyncLine status={withPersistence(status, persistence)} onRetry={retry} />
            </div>
          </>
        )}
      </div>
    </Portal>
  );
}

const SIDEBAR_KEY = "orbyn-planner.sidebar";

function readSidebarPinned(): boolean {
  try {
    const saved = browserStorage.get(SIDEBAR_KEY);
    return saved === null ? browserStorage.get("orbyn-planner.sidebar-hidden") !== "1" : saved !== "collapsed";
  }
  catch { return true; }
}

function Sidebar({ unread, width, onWidthChange, settings, onSettingsBack }: { unread: number; settings: boolean; onSettingsBack: () => void; width: number; onWidthChange: (width: number) => void }) {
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
      {settings ? <SettingsSidebar onBack={onSettingsBack} /> : <>
      <QuickFind collapsed={!pinned} />
      <div className="side-sep" aria-hidden="true" />
      <nav id="primary-navigation" aria-label="Primary" className="primary">
        {NAV.map((item) => (
          item.path === "/tasks" ? <DueNavLink key={item.path} item={item} collapsed={!pinned} /> : <NavLink key={item.path} item={item} badge={item.path === "/notifications" && unread > 0 ? String(unread) : undefined} collapsed={!pinned} />
        ))}
      </nav>
      <div className="sb-foot"><NavLink item={SETTINGS} collapsed={!pinned} /></div>
      </>}
    </aside>
  );
}

function DueNavLink({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const now = useNow();
  const due = usePlannerSelector((state) => dueCount(state.tasks, now));
  return <NavLink item={item} badge={due > 0 ? `${due} due` : undefined} amberBadge collapsed={collapsed} />;
}

/** Store subscriptions for background work must not make the whole shell render. */
function PlannerEffects() {
  const ui = useUi();
  useSubscriptionRefresh();
  useReminders((message) => ui.showToast(message));
  return null;
}

/** Whole-planner aggregates stay loading until all records are covered. */
function FullPlannerPage({ children }: { children: ReactNode }) {
  const ready = usePlannerSelector((state) => state.ready);
  const persistence = usePlannerSelector((state) => state.persistence);
  if (!ready) return <div className="empty" role={persistence.status === "failed" ? "alert" : "status"}>{persistence.status === "failed" ? persistence.reason : "Loading page…"}</div>;
  return children;
}

/** The changes the offline/error popover lists: latest outbox edit per task, labelled with the task title. */
function waitingChanges(state: PlannerState): WaitingChange[] {
  const latest = new Map<string, string>();
  for (const e of state.outbox) if (e.type === "task") latest.set(e.id, e.updatedAt);
  return [...latest].flatMap(([id, at]) => {
    const task = state.tasks.find((t) => t.id === id);
    return task ? [{ id, label: task.title, at }] : [];
  });
}
function sameWaiting(a: WaitingChange[], b: WaitingChange[]): boolean {
  return a.length === b.length && a.every((w, i) => w.id === b[i]!.id && w.label === b[i]!.label && w.at === b[i]!.at);
}

function Shell() {
  const { path, navigate, canGoBack, canGoForward, back, forward } = useRouter();
  useSearchShortcut();
  const mac = useMemo(() => isMacShell(), []);
  const phone = useMediaQuery(PHONE_QUERY);
  const sidebar = useSyncExternalStore(subscribeSidebar, getSidebarSnapshot, getSidebarSnapshot);
  const [sideWidth, setSideWidth] = useSidebarWidth();
  const main = useRef<HTMLElement>(null);
  const sheetGrid = useRef<HTMLDivElement>(null);
  const sheetMain = useRef<HTMLDivElement>(null);
  const widthFlags = useContentWidth(sheetGrid, sheetMain);
  useSheetOverlay(sheetGrid);
  const inSettings = path === "/settings";
  const settingsSidebar = inSettings && !phone && !widthFlags.tight;
  const returnTo = useRef("/today");
  useEffect(() => {
    if (!inSettings) returnTo.current = path;
  }, [path, inSettings]);
  const leaveSettings = useCallback(() => {
    navigate(returnTo.current);
    main.current?.focus();
  }, [navigate]);
  const ui = useUi();
  const windowsTitlebar = typeof document !== "undefined" && document.documentElement.getAttribute("data-titlebar") === "windows";
  // The global sync state belongs to the shell top row on every desktop page; phone keeps its current rule.
  // Select only what the top row draws: the pending count and the waiting list (retained when its content is unchanged), not the whole
  // tasks list and outbox, so an ordinary task edit does not re-render the shell.
  const pending = usePlannerSelector((state) => state.outbox.length);
  const persistence = usePlannerSelector((state) => state.persistence);
  const waiting = usePlannerSelector(waitingChanges, sameWaiting);
  const sync = useSyncState();
  const controller = useSyncController();
  const syncNow = useCallback(() => controller?.syncNow(), [controller]);
  const { status: health, retry } = useSyncStatus(pending, sync, syncNow);
  const syncStatus = withPersistence(health, persistence);
  // The page-action slot: a page registers one descriptor; the shell draws it in the top row (or the Windows title row).
  const [pageAction, setPageActionState] = useState<{ path: string; action: PageAction } | null>(null);
  const setPageAction = useCallback((action: PageAction | null) => setPageActionState(action ? { path, action } : null), [path]);
  const activePageAction = pageAction?.path === path ? pageAction.action : null;
  // The Windows title row lives outside the planner providers, so the shell publishes its sync state and action for it.
  useLayoutEffect(() => {
    if (!windowsTitlebar || phone) return;
    const entry = registerShellChrome({ sync: { status: syncStatus, retry, waiting }, action: activePageAction });
    return () => entry.unregister();
  }, [windowsTitlebar, phone, syncStatus, retry, waiting, activePageAction]);
  const currentNavigation = useRef({ canGoBack, canGoForward, back, forward });
  const navigationRegistration = useRef<ReturnType<typeof registerShellNavigation> | null>(null);
  useLayoutEffect(() => {
    currentNavigation.current = { canGoBack, canGoForward, back, forward };
    navigationRegistration.current?.update(currentNavigation.current);
  }, [canGoBack, canGoForward, back, forward]);
  useLayoutEffect(() => {
    const entry = registerShellNavigation(currentNavigation.current);
    navigationRegistration.current = entry;
    return () => {
      entry.unregister();
      if (navigationRegistration.current === entry) navigationRegistration.current = null;
    };
  }, []);
  const unread = useUnreadNotifications();
  const project = /^\/projects\/([^/]+)$/.exec(path);
  const firstRun = useFirstRun();
  /** First run is the whole screen on a phone: no tab bar under it (Planner Designs fr-phone). */
  const showFirstRun = firstRun.active && (path === "/" || path === "/today");
  const page = project ? () => <LazyRoute key="loadProject" load={loadProject} pageProps={{ id: decodeURIComponent(project[1]!) }} /> : (PAGES[path === "/" ? "/today" : path] ?? PAGES["/today"]!);

  return (
    <SettingsNavProvider active={inSettings} inSidebar={settingsSidebar}>
    <div className="app" style={{ "--side-w": `${sideWidth}px` } as CSSProperties}>
      <PlannerEffects />
      <a
        className="skip"
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        Skip to content
      </a>
      {!phone && !windowsTitlebar && (
        <TopBar
          mac={mac}
          sideHidden={sidebar?.pinned === false}
          onToggle={() => sidebar?.toggle()}
          canBack={canGoBack}
          canForward={canGoForward}
          onBack={back}
          onForward={forward}
        >
          <SyncLine status={syncStatus} onRetry={retry} waiting={waiting} />
          {activePageAction && <PageActionButton action={activePageAction} />}
        </TopBar>
      )}
      <Sidebar unread={unread} width={sideWidth} onWidthChange={setSideWidth} settings={settingsSidebar} onSettingsBack={leaveSettings} />
      <main id="content" ref={main} tabIndex={-1} className="sheet">
        <DeletionBanner />
        <div ref={sheetGrid} className={ui.taskId || ui.eventKey || ui.dayKey ? "sheet-grid has-panel" : "sheet-grid"}>
          <div ref={sheetMain} className="sheet-main"><ContentWidthContext.Provider value={widthFlags}><PageActionContext.Provider value={setPageAction}>{showFirstRun ? <FirstRun onDone={firstRun.finish} /> : ["/", "/today", "/tasks", "/calendar", "/lists"].includes(path) ? page() : <FullPlannerPage>{page()}</FullPlannerPage>}</PageActionContext.Provider></ContentWidthContext.Provider></div>
          <DayPanel />
          <IncomingTaskLink />
          <TaskPanel />
          <EventPanel />
        </div>
      </main>
      {!showFirstRun && <nav aria-label="Tabs" className="tabbar">
        {TABS.map((item) =>
          item.path === "/search" ? (
            <button key={item.path} type="button" className="tab" onClick={ui.openSearch}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </button>
          ) : (
            <NavLink key={item.path} item={item} className="tab" />
          ),
        )}
      </nav>}
      {ui.menuOpen && <PhoneMenu onClose={ui.closeMenu} unread={unread} />}
      {ui.newTaskOpen && <NewTaskDialog />}
      {ui.newEventDate !== null && <NewEventDialog />}
      {ui.searchOpen && <SearchDialog />}
      <Toast />
    </div>
    </SettingsNavProvider>
  );
}

function IncomingTaskLink() {
  const auth = useAuth(), ui = useUi();
  const tasks = usePlannerSelector((state) => state.tasks);
  useEffect(() => {
    if (import.meta.env.VITE_ECOSYSTEM_SYNC !== "1" || auth?.status !== "signedIn" || !auth.session) return;
    const query = new URLSearchParams(location.search);
    const id = query.get("orbynTask"), accountId = query.get("orbynAccount");
    if (!id || accountId !== auth.session.accountId || !/^[0-9a-f-]{36}$/i.test(id) || !tasks.some(task => task.id === id)) return;
    ui.openTask(id);
    query.delete("orbynTask"); query.delete("orbynAccount");
    history.replaceState(null, "", location.pathname + (query.size ? `?${query}` : ""));
  }, [auth?.status, auth?.session, tasks, ui]);
  return null;
}

/** Ends the splash in index.html once the account gate has a screen to show, never while it still renders nothing. */
function BootSplash() {
  const auth = useAuth();
  const status = auth?.status ?? "local";
  const bootstrapProblem = auth?.bootstrapProblem;
  useEffect(() => {
    if (status !== "loading" || bootstrapProblem) endBoot();
  }, [status, bootstrapProblem]);
  return null;
}

/** `auth` turns accounts on: signed out, the public pages show first. Without it the planner runs on this device alone. */
export function App({ store, auth, initialTaskId = null }: { store?: PlannerStore; auth?: AuthServices; /** Open this task with the panel at first paint (the match kit's panel states). */ initialTaskId?: string | null }) {
  useExternalLinks();
  return (
    <UiProvider initialTaskId={initialTaskId}>
      <PrefsProvider>
        <AuthProvider services={auth ?? null}>
          <BootSplash />
          <PlannerStores fixed={store} initialTaskId={initialTaskId}>
            <AuthGate>
              <SyncProvider>
                <RouterProvider>
                  <NotificationsProvider>
                    <Shell />
                  </NotificationsProvider>
                </RouterProvider>
              </SyncProvider>
            </AuthGate>
          </PlannerStores>
        </AuthProvider>
      </PrefsProvider>
    </UiProvider>
  );
}

/**
 * Whose planner is open: the account's own while a trusted device is signed in to it, otherwise the one kept
 * on this device alone. Each is its own database, so one account never sees another's records or outbox, and
 * the planner is built again (nothing carried over) when the account changes. A store passed in (tests) is used as is.
 */
function PlannerStores({ fixed, children, initialTaskId }: { fixed?: PlannerStore; initialTaskId: string | null; children: ReactNode }) {
  const auth = useAuth();
  // Discover the saved identity before opening any database. The auth gate still owns crypto retry UI.
  if (auth?.status === "loading") return <AuthGate>{null}</AuthGate>;
  return <ReadyPlannerStores fixed={fixed} initialTaskId={initialTaskId}>{children}</ReadyPlannerStores>;
}

function ReadyPlannerStores({ fixed, children, initialTaskId }: { fixed?: PlannerStore; initialTaskId: string | null; children: ReactNode }) {
  const auth = useAuth();
  const accountId = auth?.status === "signedIn" && auth.session ? auth.session.accountId : null;
  const memoryOnly = auth?.keysInMemory === true && accountId !== null;
  const store = useMemo(() => fixed ?? (memoryOnly && accountId ? memoryPlannerFor(accountId) : plannerFor(accountId, initialViewFor(window.location.pathname))), [fixed, accountId, memoryOnly]);
  return (
    <StoreProvider key={fixed ? "fixed" : memoryOnly ? `memory-${accountId}` : (accountId ?? "device")} store={store}>
      <UiProvider key={accountId ?? "device"} initialTaskId={initialTaskId}>
        {!fixed && accountId && !memoryOnly && <DeviceDataOffer accountId={accountId} />}
        {memoryOnly && <MemoryOnlyGuard />}
        {children}
      </UiProvider>
    </StoreProvider>
  );
}
