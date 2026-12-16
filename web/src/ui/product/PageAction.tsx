import { createContext, useContext, useLayoutEffect } from "react";
import { Icon } from "../primitives/Icon";
import type { IconName } from "../primitives/icons";

/** The one action a page can put in the top row (Calendar: New event). New task is always in the sidebar, so Today and Tasks add none. */
export interface PageAction {
  label: string;
  icon?: IconName;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * The shell owns the page-action slot: a page registers one action with `usePageAction` while it is mounted, and the shell draws it at the
 * right of the top row (or the Windows title row). The action is a small descriptor, so the Windows title row can draw it too.
 */
export const PageActionContext = createContext<((action: PageAction | null) => void) | null>(null);

export function usePageAction(action: PageAction | null): void {
  const setAction = useContext(PageActionContext);
  const label = action?.label;
  const icon = action?.icon;
  const disabled = action?.disabled ?? false;
  const onClick = action?.onClick;
  useLayoutEffect(() => {
    if (!setAction) return;
    if (label === undefined || !onClick) {
      setAction(null);
      return;
    }
    setAction({ label, icon, disabled, onClick });
    return () => setAction(null);
  }, [setAction, label, icon, disabled, onClick]);
}

export function PageActionButton({ action, disabled = false }: { action: PageAction; disabled?: boolean }) {
  return (
    <button type="button" className="ghost" disabled={disabled || action.disabled} onClick={action.onClick}>
      {action.icon && <Icon name={action.icon} small />}
      {action.label}
    </button>
  );
}

