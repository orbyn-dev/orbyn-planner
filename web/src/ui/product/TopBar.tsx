import type { ComponentProps, ReactNode } from "react";
import { Icon } from "../primitives/Icon";

type ControlProps = Pick<ComponentProps<"button">, "title" | "onContextMenu" | "onKeyDown" | "onMouseDown" | "onPointerDown" | "aria-haspopup" | "aria-expanded" | "aria-controls">;

/**
 * The one 44 px top row across the sidebar and the sheet, in browsers and on macOS: window controls and the tabs on the left, the app's mark, and the page action, search, notifications and profile on the right. Windows draws the same parts in its own title row.
 */
export function TopBar({
  mac,
  sideHidden,
  onToggle,
  canBack,
  canForward,
  onBack,
  onForward,
  backProps,
  forwardProps,
  toggleProps,
  tabs,
  brand,
  children,
}: {
  mac: boolean;
  sideHidden: boolean;
  onToggle: () => void;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  backProps?: ControlProps;
  forwardProps?: ControlProps;
  toggleProps?: ControlProps;
  tabs?: ReactNode;
  brand?: ReactNode;
  children?: ReactNode;
}) {
  const controls = (
    <>
      {mac && <span className="bar-lights" aria-hidden="true" />}
      <button {...(mac && toggleProps)} type="button" className="icon-btn" aria-label={sideHidden ? "Expand sidebar" : "Collapse sidebar"} aria-pressed={!sideHidden} onClick={onToggle}>
        <Icon name="sidebar" />
      </button>
      <button {...(mac && (canBack ? backProps : { title: backProps?.title }))} type="button" className={canBack ? "icon-btn" : "icon-btn dim"} aria-label="Back" disabled={!canBack} onClick={canBack ? onBack : undefined}>
        <Icon name="left" />
      </button>
      <button {...(mac && (canForward ? forwardProps : { title: forwardProps?.title }))} type="button" className={canForward ? "icon-btn" : "icon-btn dim"} aria-label="Forward" disabled={!canForward} onClick={canForward ? onForward : undefined}>
        <Icon name="right" />
      </button>
    </>
  );
  return (
    <header className="topbar" aria-label="Window">
      {mac && <div className="topbar-drag" data-tauri-drag-region aria-hidden="true" />}
      <div className="bar-left">
        {mac ? <div className="bar-controls">{controls}</div> : controls}
        {tabs}
      </div>
      {brand}
      <div className="bar-main">{children}</div>
    </header>
  );
}

