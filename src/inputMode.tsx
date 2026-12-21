import React, { useEffect, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { getFocusNavController } from "@decky/ui";

/**
 * Which input the player used last, so on-screen hints match it:
 * - controller: Steam Deck or gamepad buttons (LB, RT, L3…)
 * - keyboard: Steam's keyboard simulator keys (F6, Shift F7…)
 * - pointer: mouse, trackpad cursor or touch. Button hints hide and scrollbars show.
 *
 * The mode is shared by every surface and mirrored on the root element as
 * `data-dwb-input`, so stylesheets can react without re-rendering.
 */
export type InputMode = "controller" | "keyboard" | "pointer";
export type HintButton = "A" | "B" | "X" | "Y" | "LB" | "RB" | "LT" | "RT" | "L3" | "R3" | "View" | "Menu";

/** The keys Steam's keyboard simulator turns into controller buttons in Gaming Mode. */
export const KEYBOARD_KEYS: Readonly<Record<HintButton, string>> = {
  A: "Enter", B: "Esc", X: "F3", Y: "F4", LB: "F6", RB: "F7", LT: "Shift F6", RT: "Shift F7",
  L3: "Ctrl F6", R3: "Ctrl F7", View: "F8", Menu: "F9",
};

// ENavigationSourceType values carried by Steam's navigation source and button events.
const GAMEPAD = 1, KEYBOARD = 2, MOUSE = 3, TOUCH = 4, LEFT_PAD = 5, RIGHT_PAD = 6;
/** Pointer travel before a stray touch of the trackpad counts as switching to the mouse. */
const POINTER_TRAVEL = 40;

export function modeForSource(source: unknown): InputMode | null {
  switch (source) {
    case KEYBOARD: return "keyboard";
    case MOUSE: case TOUCH: return "pointer";
    case GAMEPAD: case LEFT_PAD: case RIGHT_PAD: return "controller";
    default: return null;
  }
}

let current: InputMode | null = null;
let travelled = 0;
const listeners = new Set<() => void>();
const documents = new Set<Document>();
let steamSubscription: { Unregister?: () => void } | null = null;

function steamNavigation(): any {
  try {
    return typeof getFocusNavController === "function" ? getFocusNavController() : null;
  } catch {
    return null;
  }
}

export function getInputMode(): InputMode {
  if (current === null) {
    current = modeForSource(steamNavigation()?.NavigationSource?.Value?.eActivationSourceType) ?? "controller";
  }
  return current;
}

export function setInputMode(next: InputMode): void {
  if (getInputMode() === next) return;
  current = next;
  travelled = 0;
  documents.forEach(doc => doc.documentElement?.setAttribute("data-dwb-input", next));
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? ""));
}

const watched = new Map<Window, { count: number; detach: () => void }>();

/** Follow input in a Steam window. One set of listeners per window, removed after the last caller. */
export function watchInputMode(view: Window): () => void {
  let entry = watched.get(view);
  if (!entry) {
    const doc = view.document;
    const onButton = (event: Event) =>
      setInputMode(modeForSource((event as CustomEvent).detail?.source) ?? "controller");
    const onKey = (event: KeyboardEvent) => {
      // Typing into a field, including with Steam's on-screen keyboard, isn't a change of controls.
      if (!isEditable(event.target) && !["Shift", "Control", "Alt", "Meta"].includes(event.key)) setInputMode("keyboard");
    };
    const onPointer = () => setInputMode("pointer");
    const onMove = (event: MouseEvent) => {
      if (current === "pointer") return;
      travelled += Math.abs(event.movementX || 0) + Math.abs(event.movementY || 0);
      if (travelled >= POINTER_TRAVEL) setInputMode("pointer");
    };
    view.addEventListener("vgp_onbuttondown", onButton, true);
    view.addEventListener("keydown", onKey, true);
    view.addEventListener("pointerdown", onPointer, true);
    view.addEventListener("wheel", onPointer, { capture: true, passive: true });
    view.addEventListener("mousemove", onMove, { capture: true, passive: true });
    documents.add(doc);
    doc.documentElement?.setAttribute("data-dwb-input", getInputMode());
    if (!steamSubscription) {
      try {
        steamSubscription = steamNavigation()?.NavigationSource?.Subscribe?.((value: any) => {
          const mode = modeForSource(value?.eActivationSourceType);
          if (mode) setInputMode(mode);
        }) ?? {};
      } catch {
        steamSubscription = {};
      }
    }
    entry = {
      count: 0,
      detach: () => {
        view.removeEventListener("vgp_onbuttondown", onButton, true);
        view.removeEventListener("keydown", onKey, true);
        view.removeEventListener("pointerdown", onPointer, true);
        view.removeEventListener("wheel", onPointer, { capture: true });
        view.removeEventListener("mousemove", onMove, { capture: true });
        documents.delete(doc);
        doc.documentElement?.removeAttribute("data-dwb-input");
      },
    };
    watched.set(view, entry);
  }
  const live = entry;
  live.count += 1;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    live.count -= 1;
    if (live.count > 0) return;
    live.detach();
    watched.delete(view);
    if (!watched.size) {
      try { steamSubscription?.Unregister?.(); } catch { /* Steam internals changed */ }
      steamSubscription = null;
    }
  };
}

export function useInputMode(): InputMode {
  return useSyncExternalStore(subscribe, getInputMode, getInputMode);
}

/**
 * Track input in the window this element renders in. Plugin code runs in Steam's shared
 * context, so the listeners go on the element's own window.
 */
export function useInputWatcher(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const view = ref.current?.ownerDocument?.defaultView;
    return view ? watchInputMode(view) : undefined;
  }, [ref]);
}

/** The text a hint shows for the current input, or null when the pointer is in use. */
export function hintLabel(button: HintButton, mode: InputMode): string | null {
  if (mode === "pointer") return null;
  return mode === "keyboard" ? KEYBOARD_KEYS[button] : button;
}

/**
 * A button or key glyph. With a mouse or touch, it shows `pointer` instead (nothing by default),
 * because the control it sits on can be clicked directly.
 */
export function ButtonHint({ button, className = "dwb-bumper dwb-bumper-hint", label, pointer = null }: {
  button: HintButton;
  className?: string;
  label?: string;
  pointer?: ReactNode;
}) {
  const text = hintLabel(button, useInputMode());
  if (text === null) return <>{pointer}</>;
  const key = text !== button;
  return (
    <span className={className + (key ? " is-key" : "")} aria-label={label ?? (key ? text : button + " button")}>
      {text}
    </span>
  );
}
