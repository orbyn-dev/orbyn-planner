import { signedInBridge } from "../state/services/bridgeSession";
import { mountPlannerBridge } from "./plannerBridge";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { AssistantContext, useAssistantIdentity, useShellAssistant } from "../state/assistantIdentity";
import { Icon } from "../ui/primitives/Icon";
import { Portal } from "../ui/primitives/Portal";
import { useDialog } from "../ui/primitives/useDialog";
import { DayPanel, EventErrorBanner, EventPanel, NewEventDialog } from "../features/calendar";
import { AuthGate, DeletionBanner, DeviceDataOffer, MemoryOnlyGuard } from "../features/account";
import { NotificationsProvider, useUnreadNotifications } from "../state/notifications";
import { dueCount, NewTaskDialog, TaskPanel } from "../features/tasks";
import { loadSettingsPage, SettingsNavProvider } from "../features/settings";
import { FirstRun, useFirstRun } from "../features/firstRun";
import { SearchDialog } from "../features/search";
import { initialViewFor, memoryPlannerFor, plannerFor } from "../data/local/planners";
import { StoreProvider, usePlannerSelector, useStore } from "../state/store";
import type { PlannerState, PlannerStore } from "../core/planner/types";
import { Toast } from "../ui/primitives/Toast";
import { useNow } from "../state/clock";
import { SyncProvider } from "../state/sync";
import { useExternalLinks } from "../lib/links";
import { UiProvider, useUi } from "../ui/product/UiProvider";
import { AuthProvider, useAuth, usePlannerAccountId } from "../state/account";
import type { AuthServices } from "../state/services/auth";
import { PrefsProvider, usePrefs } from "../state/prefs";
import { useReminders } from "../state/reminders";
import { useRecordDay } from "../state/dayPlan";
import { useSubscriptionRefresh } from "../state/subscriptions";
import { TodayPage } from "../features/today";
import { initialsOf } from "../lib/initials";
import { getSidebarSnapshot, subscribeSidebar } from "./sidebarControls";
import { PHONE_MENU, TABS } from "./nav";
import { NavLink } from "./NavLink";
import { ShellBrand, ShellTabs, ShellTools } from "./ShellBar";
import { Sidebar } from "./Sidebar";
import { shortcutTitle } from "../lib/shortcuts";
import { shortcutText, useShortcuts } from "../state/shortcuts";
import { useShellMenu } from "./shellMenus";
import { ShellShortcuts } from "./ShellShortcuts";
import { SyncLine, useSyncStatus, withPersistence, type WaitingChange } from "../features/sync";
import { useSyncController, useSyncState } from "../state/sync";
import { RouterProvider, useRouter } from "../state/router";
import { registerShellNavigation } from "./desktopShell";
import { TopBar } from "../ui/product/TopBar";
import { PageActionContext, type PageAction } from "../ui/product/PageAction";
import { registerShellChrome, type ShellChromeSnapshot } from "./shellChrome";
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
const loadAssistant = () => import("../features/assistant/AssistantPage").then((m) => ({ default: m.AssistantPage }));
const loadProgress = () => import("../features/progress/ProgressPage").then((m) => ({ default: m.ProgressPage }));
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
  "/assistant": () => <LazyRoute key="loadAssistant" load={loadAssistant} pageProps={{}} />,
  "/progress": () => <LazyRoute key="loadProgress" load={loadProgress} pageProps={{}} />,
  "/notifications": () => <LazyRoute key="loadNotifications" load={loadNotifications} pageProps={{}} />,
  "/settings": () => <LazyRoute key="loadSettings" load={loadSettings} pageProps={{}} />,
  "/completed": () => <LazyRoute key="loadCompleted" load={loadCompleted} pageProps={{}} />,
};

/** The phone menu (p-phone-menu): Notifications with its unread count, Lists, Projects, Progress and Settings, then who is signed in and the sync state. */
function PhoneMenu({ onClose }: { onClose: () => void }) {
  const unread = useUnreadNotifications();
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

/** Store subscriptions for background work must not make the whole shell render. */
function PlannerEffects() {
  const { commands, ownerClient } = useStore();
  const available = usePlannerSelector(s => s.ready && s.persistence.status === "ok");
  const { status, session, services, keysInMemory } = useAuth() ?? {};
  useLayoutEffect(() => {
    if (!available || ownerClient) return;
    if (commands.profileId === "device") {
      if (!status || status === "local") return mountPlannerBridge(commands);
      return;
    }
    if (status === "signedIn" && session && services && !keysInMemory)
      return mountPlannerBridge(signedInBridge(commands, services));
  }, [commands, available, ownerClient, status, session, services, keysInMemory]);
  const ui = useUi();
  useSubscriptionRefresh();
  useRecordDay();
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

/**
 * The top row's live state: sync, due and unread counts, and who is signed in. It is its own component so a task edit or the clock redraws
 * the row, not the whole shell. The Windows title row lives outside the planner providers, so there the state is published instead of drawn.
 */
function ShellTop({ action, windows, mac, sideHidden, onToggle }: { action: PageAction | null; windows: boolean; mac: boolean; sideHidden: boolean; onToggle: () => void }) {
  const { path, navigate, canGoBack, canGoForward, back, forward } = useRouter();
  const { openSearch } = useUi();
  const auth = useAuth();
  const now = useNow();
  const { prefs } = usePrefs();
  const due = usePlannerSelector((state) => prefs.sidebarPages.includes("/tasks") ? 0 : dueCount(state.tasks, now));
  const unread = useUnreadNotifications();
  const pending = usePlannerSelector((state) => state.outbox.length);
  const persistence = usePlannerSelector((state) => state.persistence);
  const waiting = usePlannerSelector(waitingChanges, sameWaiting);
  const sync = useSyncState();
  const controller = useSyncController();
  const syncNow = useCallback(() => controller?.syncNow(), [controller]);
  const { status, retry } = useSyncStatus(pending, sync, syncNow);
  const openAuth = auth?.openAuth;
  const signIn = useMemo(() => (openAuth ? () => openAuth("signin") : null), [openAuth]);
  const assistant = useAssistantIdentity();
  const chrome: ShellChromeSnapshot = {
    sync: { status: withPersistence(status, persistence), retry, waiting },
    assistant, sidebarPages: prefs.sidebarPages, action, path, navigate, due, unread, openSearch, signIn,
    account: auth?.session ? { name: auth.session.name, email: auth.session.email } : null,
  };
  const published = useRef<ReturnType<typeof registerShellChrome> | null>(null);
  useLayoutEffect(() => {
    if (!windows) return;
    if (published.current) published.current.update(chrome);
    else published.current = registerShellChrome(chrome);
  });
  useLayoutEffect(() => () => {
    published.current?.unregister();
    published.current = null;
  }, [windows]);
  const shortcuts = useShortcuts();
  const menu = useShellMenu();
  if (windows) return null;
  const toggle = sideHidden ? "Expand sidebar" : "Collapse sidebar";
  return (
    <TopBar mac={mac} sideHidden={sideHidden} onToggle={onToggle} canBack={canGoBack} canForward={canGoForward} onBack={back} onForward={forward}
      backProps={{ ...menu("Back", "back"), title: shortcutTitle("Back", shortcutText("back", shortcuts)) }}
      forwardProps={{ ...menu("Forward", "forward"), title: shortcutTitle("Forward", shortcutText("forward", shortcuts)) }}
      toggleProps={{ title: shortcutTitle(toggle, shortcutText("toggle-sidebar", shortcuts)) }}
      tabs={<ShellTabs chrome={chrome} />} brand={<ShellBrand />}>
      <ShellTools chrome={chrome} />
    </TopBar>
  );
}

function Shell() {
  const assistant = useShellAssistant();
  const { path, navigate, canGoBack, canGoForward, back, forward } = useRouter();
  const title = path === "/assistant" ? assistant?.name ?? "Assistant" : null;
  useLayoutEffect(() => {
    if (!title) return;
    const previous = document.title;
    document.title = title + " – Orbyn Planner";
    return () => { document.title = previous; };
  }, [title]);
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
  // The page-action slot: a page registers one descriptor; the top row draws it.
  const [pageAction, setPageActionState] = useState<{ path: string; action: PageAction } | null>(null);
  const setPageAction = useCallback((action: PageAction | null) => setPageActionState(action ? { path, action } : null), [path]);
  const activePageAction = pageAction?.path === path ? pageAction.action : null;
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
  const project = /^\/projects\/([^/]+)$/.exec(path);
  const firstRun = useFirstRun();
  /** First run is the whole screen on a phone: no tab bar under it (Planner Designs fr-phone). */
  const showFirstRun = firstRun.active && (path === "/" || path === "/today");
  const page = project ? () => <LazyRoute key="loadProject" load={loadProject} pageProps={{ id: decodeURIComponent(project[1]!) }} /> : (PAGES[path === "/" ? "/today" : path] ?? PAGES["/today"]!);

  return (
    <AssistantContext.Provider value={assistant}>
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
      <ShellShortcuts setup={showFirstRun} newEvent={path === "/calendar" ? activePageAction?.onClick : undefined}>
        {!phone && <ShellTop action={activePageAction} windows={windowsTitlebar} mac={mac} sideHidden={sidebar?.pinned === false} onToggle={() => sidebar?.toggle()} />}
        <Sidebar setup={showFirstRun} onSettingsBack={settingsSidebar ? leaveSettings : undefined} width={sideWidth} onWidthChange={setSideWidth} />
      </ShellShortcuts>
      <main id="content" ref={main} tabIndex={-1} className="sheet">
        <DeletionBanner />
        <EventErrorBanner />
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
      {ui.menuOpen && <PhoneMenu onClose={ui.closeMenu} />}
      {ui.newTaskOpen && <NewTaskDialog />}
      {ui.newEventDate !== null && <NewEventDialog />}
      {ui.searchOpen && <SearchDialog />}
      <Toast />
    </div>
    </SettingsNavProvider>
    </AssistantContext.Provider>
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
  const accountId = usePlannerAccountId();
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
