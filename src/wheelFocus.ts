import { useEffect, type RefObject } from "react";
import { getFocusNavController } from "@decky/ui";

// ENavigationSourceType.MOUSE. Steam draws focus styles (gpfocus and every focusClassName)
// only while the navigation source is GAMEPAD or KEYBOARD_SIMULATOR.
const MOUSE = 3;

/**
 * Steam leaves gamepad mode only after a mouse click or about 500px of pointer movement, so a
 * wheel scroll leaves the last selection outlined. Switch to mouse mode instead: Steam hides the
 * outline but keeps the selection, and the next controller press shows it again where it was.
 */
export function hideFocusOnWheel(event: Pick<WheelEvent, "deltaX" | "deltaY">): void {
  if (!event.deltaX && !event.deltaY) return;
  try {
    const nav = getFocusNavController();
    if (nav?.NavigationSource?.Value?.eActivationSourceType === MOUSE) return;
    nav?.ChangeNavigationSource?.(MOUSE, -1);
  } catch {
    // Steam internals changed. Keep the outline rather than interfere with scrolling.
  }
}

const watchers = new WeakMap<Window, number>();

/** Listen for wheel scrolls in a Steam window. One listener per window, removed after the last caller. */
export function watchWheel(view: Window): () => void {
  const count = watchers.get(view) ?? 0;
  if (!count) view.addEventListener("wheel", hideFocusOnWheel, { capture: true, passive: true });
  watchers.set(view, count + 1);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const left = (watchers.get(view) ?? 1) - 1;
    if (left > 0) {
      watchers.set(view, left);
      return;
    }
    watchers.delete(view);
    view.removeEventListener("wheel", hideFocusOnWheel, { capture: true });
  };
}

/**
 * Hide the selection outline while the mouse wheel scrolls the window this element renders in.
 * Plugin code runs in Steam's shared context, so the listener goes on the element's own window.
 */
export function useWheelHidesFocus(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const view = ref.current?.ownerDocument?.defaultView;
    return view ? watchWheel(view) : undefined;
  }, [ref]);
}
