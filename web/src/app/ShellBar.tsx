import { useShellMenu } from "./shellMenus";
import type { ShortcutId } from "../core/shortcuts/actions";
import type { MouseEvent } from "react";
import { SyncLine } from "../features/sync";
import { hasMacShortcuts, shortcutText, useShortcuts } from "../state/shortcuts";
import { ariaShortcut, shortcutTitle, shortcutHint } from "../lib/shortcuts";
import { isCurrentPath } from "../state/router";
import { assistantLabel, Face } from "../ui/product/Face";
import { Icon } from "../ui/primitives/Icon";
import { PageActionButton } from "../ui/product/PageAction";
import { PAGE_ITEMS } from "../ui/product/navigation";
import { ProfileMenu } from "./ProfileMenu";
import type { ShellChromeSnapshot } from "./shellChrome";

/**
 * The parts of the top row every desktop platform shares. They take the shell's published snapshot rather than its contexts, because the
 * Windows title row lives outside the planner providers.
 */

/** A link with a real address that also works where there is no router, and does nothing while a dialog holds the background. */
function ShellLink({ to, chrome, disabled, children, ...rest }: { to: string; chrome: Pick<ShellChromeSnapshot, "path" | "navigate">; disabled: boolean } & Omit<React.ComponentProps<"a">, "href" | "onClick">) {
  const go = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!disabled) chrome.navigate(to);
  };
  return (
    <a {...rest} href={disabled ? undefined : to} aria-disabled={disabled || undefined} aria-current={isCurrentPath(chrome.path, to) ? "page" : undefined} onClick={go}>
      {children}
    </a>
  );
}

/** Try the normal layout first whenever the row or its contents resize. The packaged Mac has its own layout. */
function fitTabs(tabs: HTMLElement | null) {
  if (!tabs) return;
  const bar = tabs.closest("header");
  const tools = bar?.querySelector(".bar-main, .desktop-main");
  if (!bar || !tools || bar.closest('[data-titlebar="overlay"]') || typeof ResizeObserver === "undefined") return;
  const overflows = () => tools.getBoundingClientRect().right > bar.getBoundingClientRect().right;
  const fit = () => {
    tabs.removeAttribute("data-compact");
    tabs.removeAttribute("data-dense");
    if (!overflows()) return;
    tabs.setAttribute("data-compact", "");
    if (overflows()) tabs.setAttribute("data-dense", "");
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(bar);
  observer.observe(tabs);
  observer.observe(tools);
  return () => observer.disconnect();
}

type PageChrome = Pick<ShellChromeSnapshot, "path" | "navigate" | "sidebarPages" | "due" | "assistant">;

export function ShellTabs({ chrome, disabled = false, sidebar = false }: { chrome: PageChrome; disabled?: boolean; sidebar?: boolean }) {
  const menu = useShellMenu();
  const shortcuts = useShortcuts();
  const items = PAGE_ITEMS.filter(({ path }) => chrome.sidebarPages.includes(path) === sidebar);
  if (!items.length) return null;
  return (
    <nav ref={sidebar ? undefined : fitTabs} id={sidebar ? undefined : "primary-navigation"} aria-label={sidebar ? "Pages" : "Primary"} className={sidebar ? "side-pages" : "shell-tabs"}>
      {items.map((item) => {
        const due = item.path === "/tasks" && chrome.due > 0 ? chrome.due : 0;
        const assistant = item.path === "/assistant";
        const name = assistant ? assistantLabel(chrome.assistant) : due ? `${item.label}, ${due} due` : item.label;
        return (
          <ShellLink {...menu(assistant ? chrome.assistant.name : item.label, item.path)} key={item.path} to={item.path} chrome={chrome} disabled={disabled} className={sidebar ? "nav" : "shell-tab"} aria-label={name} title={shortcutTitle(name, shortcutText(item.path.slice(1) as ShortcutId, shortcuts))}>
            {assistant ? <Face {...chrome.assistant} /> : <Icon name={item.icon} />}
            <span className={"lbl side-label" + (assistant ? " ap-name" : "")}>{assistant ? chrome.assistant.name : item.label}</span>
            {due > 0 && <span className="n amber">{due}</span>}
          </ShellLink>
        );
      })}
    </nav>
  );
}

/** Same timeline as the launch mark. Pointer events pass through to the window drag region. */
export function ShellBrand() {
  return (
    <div className="shell-brand">
      <svg viewBox="108 108 296 296" aria-hidden="true" focusable="false">
        <circle cx="256" cy="256" r="124.5" fill="none" stroke="currentColor" strokeWidth="29" />
        <g fill="currentColor">
          <rect x="211" y="193" width="20" height="129" rx="10" />
          <rect x="246" y="200" width="71" height="31" rx="12" />
          <rect x="246" y="250" width="54" height="31" rx="12" />
          <rect x="246" y="300" width="71" height="22" rx="11" />
        </g>
        <circle cx="344.03" cy="167.97" r="31" fill="var(--blue-solid)" />
      </svg>
      <span>Orbyn Planner</span>
    </div>
  );
}

/** Healthy sync is quiet and reads in the profile menu; anything that needs attention shows here. */
const needsAttention = (kind: string) => kind === "offline" || kind === "error" || kind === "unsaved" || kind === "memory";

export function ShellTools({ chrome, disabled = false, onQuit }: { chrome: ShellChromeSnapshot; disabled?: boolean; onQuit?: () => void }) {
  const { sync, action, unread } = chrome;
  const menu = useShellMenu();
  const shortcuts = useShortcuts();
  const search = hasMacShortcuts() ? shortcutText("search", shortcuts) : shortcutHint("K");
  const keys = hasMacShortcuts() ? ariaShortcut(shortcuts.search) : "Control+K Meta+K";
  const bell = unread > 0 ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <>
      {needsAttention(sync.status.kind) && <SyncLine status={sync.status} onRetry={sync.retry} waiting={sync.waiting} disabled={disabled} />}
      {action && <PageActionButton action={action} disabled={disabled} />}
      <button type="button" className="shell-icon" aria-label="Search or add" aria-keyshortcuts={keys} title={shortcutTitle("Search or add", search)} disabled={disabled} onClick={chrome.openSearch}>
        <Icon name="search" />
      </button>
      <ShellLink {...menu("Notifications", "bell")} to="/notifications" chrome={chrome} disabled={disabled} className="shell-icon" aria-label={bell} title={shortcutTitle(bell, shortcutText("notifications", shortcuts))}>
        <Icon name="bell" />
        {unread > 0 && <span className="shell-dot" aria-hidden="true" />}
      </ShellLink>
      <ProfileMenu chrome={chrome} disabled={disabled} onQuit={onQuit} />
    </>
  );
}
