import { useCallback, useEffect, useRef, useState } from "react";
import { usePopoverPresence } from "../../ui/primitives/usePopover";
import { Portal } from "../../ui/primitives/Portal";

export type BookingAction = "copy" | "paste" | "duplicate";
export function CalendarContextMenu({ x, y, label, event, canPaste, onAction, onClose }: {
  x: number; y: number; label: string; event: boolean; canPaste: boolean;
  onAction: (action: BookingAction) => void; onClose: (restore: boolean) => void;
}) {
  usePopoverPresence(true);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x, y });
  const place = useCallback((element: HTMLDivElement | null) => {
    ref.current = element;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    setPosition({ x: Math.max(0, Math.min(x, window.innerWidth - rect.width)), y: Math.max(0, Math.min(y, window.innerHeight - rect.height)) });
    (element.querySelector<HTMLElement>("button:not(:disabled)") ?? element).focus();
  }, [x, y]);
  useEffect(() => {
    const outside = (event: Event) => { if (event.target instanceof Node && !ref.current?.contains(event.target)) onClose(false); };
    const close = () => onClose(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("contextmenu", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("contextmenu", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [onClose]);
  const mac = /Mac|iPhone|iPad/.test(`${navigator.platform} ${navigator.userAgent}`);
  return <Portal><div ref={place} className="calendar-context" role="menu" aria-label="Event actions" tabIndex={-1} style={{ left: position.x, top: position.y }} onKeyDown={(event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(true); }
    if (event.key === "Tab") onClose(true);
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  }}>
    <span className="calendar-context-label">{label}</span>
    {([['copy', 'Copy', 'C'], ['paste', 'Paste here', 'V'], ['duplicate', 'Duplicate', 'D']] as const).map(([action, title, key]) =>
      <button key={action} type="button" role="menuitem" disabled={action === "paste" ? !canPaste : !event} onClick={() => onAction(action)}><span>{title}</span><kbd>{mac ? "⌘" : "Ctrl+"}{key}</kbd></button>)}
  </div></Portal>;
}
