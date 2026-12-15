import { getFocusNavController } from "@decky/ui";

const FOCUS_SOURCE_BROWSER = 3; // EFocusSource.BROWSER: focus without triggering Steam auto-scroll

function findNavNodeByElement(root: any, target: Element): any {
  if (!root || !target) return null;
  const stack: any[] = [root];
  const visited = new Set<any>();
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || visited.has(node)) continue;
    visited.add(node);
    const el = node.Element ?? node.m_element;
    if (el === target) {
      return node;
    }
    const children = node.m_rgChildren;
    if (Array.isArray(children)) {
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push(children[i]);
      }
    }
  }
  return null;
}

export function focusGamepadElement(navHandle: any, element: HTMLElement | null): boolean {
  let focused = false;

  try {
    if (typeof navHandle?.TakeFocus === "function") {
      focused = navHandle.TakeFocus(FOCUS_SOURCE_BROWSER) !== false;
    } else if (typeof navHandle?.BTakeFocus === "function") {
      focused = navHandle.BTakeFocus(FOCUS_SOURCE_BROWSER) !== false;
    } else if (typeof navHandle?.Node === "function") {
      const node = navHandle.Node();
      if (typeof node?.BTakeFocus === "function") {
        focused = node.BTakeFocus(FOCUS_SOURCE_BROWSER) !== false;
      }
    }
  } catch {
    // Fall back to nav tree lookup / DOM focus
  }

  if (!focused && element) {
    try {
      const focusNav = getFocusNavController();
      const ctx =
        focusNav?.GetActiveContext?.() ||
        focusNav?.m_ActiveContext ||
        focusNav?.m_LastActiveContext;
      const activeTree =
        ctx?.FindNavTreeInFocusedWindow?.() ||
        ctx?.m_LastActiveFocusNavTree ||
        ctx?.m_LastActiveNavTree;
      const root = activeTree?.Root || activeTree?.m_Root;
      const navNode = findNavNodeByElement(root, element);
      if (typeof navNode?.BTakeFocus === "function") {
        focused = navNode.BTakeFocus(FOCUS_SOURCE_BROWSER) !== false;
      }
    } catch {
      // Fall back to DOM focus
    }
  }

  if (element && typeof element.focus === "function") {
    try {
      element.focus({ preventScroll: true });
      if (!focused && (!element.ownerDocument || element.ownerDocument.activeElement === element)) {
        focused = true;
      }
    } catch {
      // Ignore DOM focus errors
    }
  }

  return focused;
}
