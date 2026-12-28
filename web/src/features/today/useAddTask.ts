import { useEffect, useRef } from "react";
import { useUi } from "../../ui/product/UiProvider";
import { focusIsNowhere } from "../../lib/focus";

/** Opens New task from a button that the new task takes away. Focus then goes to `target`, unless it is already somewhere. */
export function useAddTask(target: () => HTMLElement | null | undefined): (defaults?: { projectId: string }) => void {
  const ui = useUi();
  const adding = useRef(false);
  useEffect(() => {
    if (ui.newTaskOpen || !adding.current) return;
    adding.current = false;
    if (focusIsNowhere()) target()?.focus({ preventScroll: true });
  }, [ui.newTaskOpen, target]);
  return (defaults) => {
    adding.current = true;
    ui.openNewTask(defaults);
  };
}
