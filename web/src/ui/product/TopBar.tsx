import type { ReactNode } from "react";
import { Icon } from "../primitives/Icon";

/**
 * The one 44 px top row across the sidebar and the sheet: window controls on the left, the global sync state and the page-action slot on
 * the right. The old title row was macOS-only and carried no sync or action; this row is the app.shell top row.
 */
export function TopBar({
  mac,
  sideHidden,
  onToggle,
  canBack,
  canForward,
  onBack,
  onForward,
  children,
}: {
  mac: boolean;
  sideHidden: boolean;
  onToggle: () => void;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="topbar" aria-label="Window">
      {mac && <div className="topbar-drag" data-tauri-drag-region aria-hidden="true" />}
      <div className="bar-left">
        {mac && <span className="bar-lights" aria-hidden="true" />}
        <button type="button" className="icon-btn" aria-label={sideHidden ? "Expand sidebar" : "Collapse sidebar"} aria-pressed={!sideHidden} onClick={onToggle}>
          <Icon name="sidebar" />
        </button>
        <button type="button" className={canBack ? "icon-btn" : "icon-btn dim"} aria-label="Back" disabled={!canBack} onClick={canBack ? onBack : undefined}>
          <Icon name="left" />
        </button>
        <button type="button" className={canForward ? "icon-btn" : "icon-btn dim"} aria-label="Forward" disabled={!canForward} onClick={canForward ? onForward : undefined}>
          <Icon name="right" />
        </button>
      </div>
      <div className="bar-main">{children}</div>
    </header>
  );
}

