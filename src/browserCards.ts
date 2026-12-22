import type { MutableRefObject } from "react";
import { focusGamepadElement } from "./gamepadFocus";

/** Steam's navigation handles for the mounted cards, by app ID. */
export type CardNavs = MutableRefObject<Map<number, any>>;

/** Run once a render has reached the screen and paginated rows have mounted. */
export function afterRender(run: () => void) {
  window.requestAnimationFrame(() => window.requestAnimationFrame(run));
}

/** Select a card, or a control that isn't one. */
export function focusCard(navs: CardNavs, target: HTMLElement) {
  focusGamepadElement(navs.current.get(Number(target.dataset.dwbAppid)), target);
}

/** Select the card about one screen up (-1) or down (1). */
export function pageCards(container: HTMLElement | null, direction: number) {
  if (!container) return;
  const cards = Array.from(container.querySelectorAll<HTMLElement>(".dwb-card"));
  const current = cards.find(card => card.matches(".gpfocus, .dwb-focused, :focus"));
  if (!current) {
    if (direction > 0 && cards.length) focusGamepadElement(null, cards[0]);
    return;
  }
  const rect = current.getBoundingClientRect();
  const targetY = rect.top + direction * Math.max(rect.height, container.clientHeight - rect.height);
  let closest: HTMLElement | null = null;
  let distance = Infinity;
  for (const card of cards) {
    const { top, left } = card.getBoundingClientRect();
    if (direction * (top - rect.top) < rect.height / 2) continue;
    const score = Math.abs(top - targetY) + Math.abs(left - rect.left);
    if (score < distance) {
      closest = card;
      distance = score;
    }
  }
  if (closest) focusGamepadElement(null, closest);
}

/** Scroll to the top and select the first card, or the selected tab when the list is empty. */
export function jumpToTop(browser: HTMLElement | null, navs: CardNavs) {
  if (!browser) return;
  const card = browser.querySelector<HTMLElement>(".dwb-card");
  const target = card ?? browser.querySelector<HTMLElement>(".dwb-main-tabs .dwb-chip-active");
  if (target) focusGamepadElement(card ? navs.current.get(Number(card.dataset.dwbAppid)) : null, target);
  browser.scrollTop = 0;
}

/** Return to a game's card after its details close, or to the nearest thing still on screen. */
export function returnToCard(browser: HTMLElement | null, navs: CardNavs, appId: number) {
  if (!browser || !browser.getClientRects().length) return;
  const target = browser.querySelector<HTMLElement>(`[data-dwb-appid="${appId}"]`) ??
    browser.querySelector<HTMLElement>(".dwb-card") ??
    browser.querySelector<HTMLElement>(".dwb-main-tabs .dwb-chip-active");
  if (!target) return;
  target.scrollIntoView({ block: "nearest" });
  focusCard(navs, target);
}
