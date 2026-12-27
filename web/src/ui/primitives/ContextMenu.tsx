import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { isDesktop } from "../../lib/platform";
import { isApple } from "../../lib/shortcuts";
import { usePopoverPresence } from "./usePopover";
import { Portal } from "./Portal";

export type ContextItem = "-" | {
  label: string;
  onSelect?: () => void;
  shortcut?: string | null;
  ariaKeys?: string;
  checked?: boolean;
  disabled?: boolean;
  swatch?: string;
  items?: readonly ContextItem[];
};

type Point = { left: number; top: number };
type Opening = {
  id: number;
  label: string;
  anchor: Point | HTMLElement;
  items: readonly ContextItem[];
  trigger: HTMLElement;
  previous: HTMLElement;
};

let dismiss: (() => void) | undefined;

export function useContextMenu(label: string, items: () => readonly ContextItem[]) {
  const { bind, menu } = useContextMenuHost();
  return { ...bind(label, items), menu };
}

/** A collection of triggers shares one portal and one set of outside listeners. */
export function useContextMenuHost(enabled = true) {
  const [opening, setOpening] = useState<Opening | null>(null);
  if (!enabled && opening) setOpening(null);
  usePopoverPresence(!!opening);
  const sequence = useRef(0);
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!opening) return;
    const { trigger, previous } = opening;
    function close() {
      setOpening(null);
      if (root.current?.contains(document.activeElement)) previous.focus({ preventScroll: true });
    }
    function outside(event: Event) {
      if (event.target instanceof Node && root.current?.contains(event.target)) return;
      close();
    }
    // WebKit can follow a Control-click contextmenu with a primary click.
    function click(event: globalThis.MouseEvent) {
      if (event.ctrlKey && trigger.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    dismiss = close;
    document.addEventListener("click", click, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("contextmenu", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      if (dismiss === close) dismiss = undefined;
      document.removeEventListener("click", click, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("mousedown", outside, true);
      document.removeEventListener("contextmenu", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [opening]);

  function bind(label: string, items: () => readonly ContextItem[]) {
    function open(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, anchor: Opening["anchor"]) {
      // Same gate as hasMacShortcuts. UI primitives cannot import state.
      if (!enabled || !isDesktop() || !isApple() || event.defaultPrevented) return;
      const entries = items();
      if (!entries.length) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss?.();
      const trigger = event.currentTarget;
      const focused = document.activeElement;
      const previous = focused instanceof HTMLElement && focused !== document.body ? focused : trigger;
      setOpening({ label, id: ++sequence.current, anchor, items: entries, previous, trigger });
    }

    function onContextMenu(event: MouseEvent<HTMLElement>) {
      open(event, { left: event.clientX, top: event.clientY });
    }

    function onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        open(event, event.target instanceof HTMLElement ? event.target : event.currentTarget);
      }
    }

    return { onContextMenu, onKeyDown };
  }

  const menu: ReactNode = opening && (
    <Portal>
      <div ref={root} onClick={(event) => event.stopPropagation()} onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}>
        <Panel key={opening.id} keyboard={opening.anchor instanceof HTMLElement} label={opening.label} items={opening.items} anchor={opening.anchor} close={() => dismiss?.()} />
      </div>
    </Portal>
  );
  return { bind, menu };
}

function place(menu: HTMLElement, anchor: Opening["anchor"], nested: boolean) {
  const { width, height } = menu.getBoundingClientRect();
  const { left, top, right, bottom } = anchor instanceof HTMLElement
    ? anchor.getBoundingClientRect()
    : { ...anchor, right: anchor.left, bottom: anchor.top };
  const margin = 8;
  const maxX = window.innerWidth - margin - width;
  const maxY = window.innerHeight - margin - height;
  let x = left;
  let y = bottom;
  if (nested) {
    // The row is inset 6px from its panel. Leave 2px between panels.
    x = right + 8;
    y = top - 6;
    if (x > maxX) x = left - 8 - width;
  } else {
    if (x > maxX) x = right - width;
    if (y > maxY) y = top - height;
  }
  menu.style.left = Math.max(margin, Math.min(x, maxX)) + "px";
  menu.style.top = Math.max(margin, Math.min(y, maxY)) + "px";
}

type Choice = Exclude<ContextItem, "-">;
type Submenu = { button: HTMLButtonElement; item: Choice; index: number; keyboard: boolean };

type PanelProps = {
  keyboard: boolean;
  label: string;
  items: readonly ContextItem[];
  anchor: Opening["anchor"];
  close: () => void;
  back?: () => void;
  onEnter?: () => void;
};

function swatchColour(value: string) {
  if (value.startsWith("--")) return `var(${value})`;
  return /^c\d+$/.test(value) ? `var(--${value})` : value;
}

function Panel({ keyboard, label, items, anchor, close, back, onEnter }: PanelProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [child, setChild] = useState<Submenu | null>(null);
  const pending = useRef<number | undefined>(undefined);
  const cancelHover = () => window.clearTimeout(pending.current);
  useLayoutEffect(() => cancelHover, []);
  const search = useRef({ text: "", time: 0 });
  const checks = items.filter((item) => item !== "-" && item.checked !== undefined).length;
  const nested = !!back;

  useLayoutEffect(() => {
    const menu = ref.current!;
    place(menu, anchor, nested);
    const first = keyboard && menu.querySelector<HTMLButtonElement>("button:enabled");
    (first || menu).focus({ preventScroll: true });
  }, [anchor, nested, keyboard]);

  function choose(item: Choice, button: HTMLButtonElement, index: number) {
    cancelHover();
    if (item.disabled) return;
    if (item.items?.length) {
      setChild({ button, item, index, keyboard: true });
      return;
    }
    // Restore before the action so a dialog can take focus and remember its opener.
    close();
    item.onSelect?.();
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    cancelHover();
    event.stopPropagation();
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const count = buttons.length;
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case "Tab": close(); break;
      case "Escape": (back ?? close)(); break;
      case "ArrowLeft": back?.(); break;
      case "ArrowRight":
        if (buttons[at]?.hasAttribute("aria-haspopup")) buttons[at]?.click();
        break;
      case "Enter": case " ": buttons[at]?.click(); break;
      case "Home": next = buttons[0]; break;
      case "End": next = buttons[count - 1]; break;
      case "ArrowDown": next = buttons[(at + 1) % count]; break;
      case "ArrowUp": next = buttons[at <= 0 ? count - 1 : at - 1]; break;
      default: {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
        const key = event.key.toLowerCase();
        const now = Date.now();
        const prefix = now - search.current.time < 500 ? search.current.text : "";
        const text = prefix === key ? key : prefix + key;
        search.current = { text, time: now };
        const start = text.length > 1 && at >= 0 ? at : at + 1;
        next = [...buttons.slice(start), ...buttons.slice(0, start)].find((button) =>
          button.getAttribute("aria-label")?.toLowerCase().startsWith(text));
      }
    }
    event.preventDefault();
    if (next) {
      setChild(null);
      next.focus();
    }
  }

  return (
    <>
      <div className="context-menu" data-submenu={nested || undefined} ref={ref} role="menu" aria-label={label} tabIndex={-1} onMouseEnter={onEnter} onKeyDown={keyDown}>
        {items.map((item, index) => {
          if (item === "-") return <hr key={index} />;
          const hintId = item.shortcut && !item.ariaKeys ? `${id}-key-${index}` : undefined;
          const submenu = !!item.items?.length;
          const role = item.checked === undefined ? "menuitem" : checks > 1 ? "menuitemradio" : "menuitemcheckbox";
          return (
            <button type="button" key={index} tabIndex={-1} role={role} aria-label={item.label}
              aria-keyshortcuts={item.ariaKeys} aria-describedby={hintId}
              aria-checked={item.checked} disabled={item.disabled} aria-haspopup={submenu ? "menu" : undefined}
              aria-expanded={submenu ? child?.index === index : undefined}
              onMouseEnter={(event) => {
                cancelHover();
                const button = event.currentTarget;
                if (item.disabled || button === child?.button) return;
                const enter = () => {
                  button.focus({ preventScroll: true });
                  setChild(submenu ? { button, item, index, keyboard: false } : null);
                };
                // Allow a diagonal trip across another row to the open submenu.
                if (child) pending.current = window.setTimeout(enter, 200);
                else enter();
              }}
              onClick={(event) => choose(item, event.currentTarget, index)}>
              {checks > 0 && <span className="context-tick">{item.checked && <svg className="ic" aria-hidden="true" viewBox="0 0 12 12"><path d="M2.5 6.5 5 9l4.5-6" /></svg>}</span>}
              {item.swatch && <span className="context-dot" style={{ background: swatchColour(item.swatch) }} />}
              <span className="context-label">{item.label}</span>
              {item.shortcut && <span id={hintId} className="context-key">{item.shortcut}</span>}
              {submenu && <svg className="ic" aria-hidden="true" viewBox="0 0 12 12"><path d="m4.5 2.5 3.5 3.5-3.5 3.5" /></svg>}
            </button>
          );
        })}
      </div>
      {child?.item.items && (
        <Panel key={child.index} keyboard={child.keyboard} label={child.item.label} items={child.item.items} anchor={child.button} close={close}
          onEnter={cancelHover} back={() => {
            cancelHover();
            setChild(null);
            child.button.focus({ preventScroll: true });
          }} />
      )}
    </>
  );
}
