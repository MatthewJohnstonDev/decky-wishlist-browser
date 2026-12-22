import { GamepadButton, type GamepadEvent } from "@decky/ui";

export interface BrowserActions {
  /** Returns false to leave the move to Steam. */
  moveDownOrRight: (source: EventTarget | null, down: boolean) => boolean;
  stepTab: (step: -1 | 1) => void;
  /** Holding a trigger repeats, so a list can keep paging. */
  stepSection: (step: -1 | 1, repeat: boolean) => void;
  jumpToTop: () => void;
  openSearch: () => void;
  /** Left out on tabs without filters. */
  openFilters?: () => void;
  /** X: Collections, Presets or Mark all seen. Left out on tabs without one. */
  secondary?: () => void;
}

/** The browser's controller buttons. Anything without an action here stays with Steam. */
export function handleBrowserButton(event: GamepadEvent, actions: BrowserActions) {
  if (event.defaultPrevented) return;
  const { button, is_repeat } = event.detail;
  const once = (action?: () => void) => {
    if (action && !is_repeat) action();
    return !!action;
  };
  const run = () => {
    switch (button) {
      case GamepadButton.DIR_DOWN:
      case GamepadButton.DIR_RIGHT:
        return actions.moveDownOrRight(event.target, button === GamepadButton.DIR_DOWN);
      case GamepadButton.BUMPER_LEFT: return once(() => actions.stepTab(-1));
      case GamepadButton.BUMPER_RIGHT: return once(() => actions.stepTab(1));
      case GamepadButton.TRIGGER_LEFT: actions.stepSection(-1, !!is_repeat); return true;
      case GamepadButton.TRIGGER_RIGHT: actions.stepSection(1, !!is_repeat); return true;
      case GamepadButton.SELECT: return once(actions.jumpToTop);
      case GamepadButton.LSTICK_CLICK: return once(actions.openSearch);
      case GamepadButton.RSTICK_CLICK: return once(actions.openFilters);
      case GamepadButton.SECONDARY: return once(actions.secondary);
      default: return false;
    }
  };
  if (!run()) return;
  event.stopPropagation();
  event.preventDefault();
}
