// DOM order stays stable even while the offers scroll behind the pinned controls.
// Only compare positions within a horizontal group (history controls can wrap).
const controls = "button, .DialogButton, [role=button], .dwb-detail-tab, .dwb-about, .dwb-retail-row:not(.dwb-kicker), .dwb-review-card";
const groups = ".dwb-media-controls, .dwb-deck-links, .dwb-detail-info, .dwb-detail-tabs, .dwb-history-controls, .dwb-history-cursor, .dwb-review-controls";

function currentControl(root: HTMLElement, source: EventTarget | null) {
  const origin = (source as Element | null)?.closest?.<HTMLElement>(controls);
  const current = origin && root.contains(origin) ? origin :
    root.querySelector<HTMLElement>(".dwb-highlight, .gpfocus:is(button, .DialogButton, [role=button])") ??
    root.ownerDocument.activeElement?.closest<HTMLElement>(controls);
  return current && root.contains(current) ? current : null;
}

export const primaryStore = ".dwb-detail-actions > button";
export const previousGame = ".dwb-detail-nav > button:first-of-type";
export const nextGame = ".dwb-detail-nav > button:last-of-type";
const selectedTab = ".dwb-detail-tabs .is-selected";

// A new game remounts the overview. Remember the control by role, never a specific
// retailer or review row whose action could change under the player's thumb.
export function pagingFocus(root: HTMLElement | null, source: EventTarget | null) {
  const current = root && currentControl(root, source);
  if (!current) return primaryStore;
  for (const selector of [previousGame, nextGame, ".dwb-steam-shortcut", ".dwb-about", ".dwb-expand",
    ".dwb-deck-links > button:first-child", ".dwb-deck-links > button:last-child",
    ".dwb-media-strip + .dwb-trailer-control", ".dwb-trailer-control",
    '[aria-label="Previous media"]', '[aria-label="Next media"]', ".dwb-game-info button"]) {
    if (current.matches(selector)) return selector;
  }
  const tabRow = current.closest(".dwb-detail-tabs");
  if (tabRow) return ".dwb-detail-tab:nth-child(" + (Array.from(tabRow.children).indexOf(current) + 1) + ")";
  if (current.closest(".dwb-price-panel")) return selectedTab;
  if (current.closest(".dwb-media-controls")) return ".dwb-media-thumb[aria-current=true]";
  return primaryStore;
}

// The media player and synopsis are siblings in the DOM, but only form
// consecutive vertical rows when the responsive layout stacks them.
function overviewColumns(root: HTMLElement) {
  const media = root.querySelector?.<HTMLElement>(".dwb-media-controls");
  const synopsis = root.querySelector?.<HTMLElement>(".dwb-synopsis");
  if (!media || !synopsis || !synopsis.getClientRects().length ||
      media.getBoundingClientRect().right > synopsis.getBoundingClientRect().left) return null;
  return { media, synopsis };
}

function available(el: HTMLElement) {
  return !el.matches(":disabled, [aria-disabled=true], .Disabled") && el.getClientRects().length > 0;
}

export function horizontalTarget(root: HTMLElement, source: EventTarget | null, step: -1 | 1) {
  const current = currentControl(root, source);
  if (!current) return null;
  const header = current.closest(".dwb-detail-info");
  if (header) {
    // The optional current Steam price shortcut sits immediately before the primary store.
    const buttons = Array.from(header.querySelectorAll<HTMLElement>(controls)).filter(available);
    return buttons[buttons.indexOf(current) + step] ?? current;
  }
  const columns = overviewColumns(root);
  if (!columns) return null;
  const { media, synopsis } = columns;
  const inMedia = media.contains(current);
  if (!inMedia && !synopsis.contains(current)) return null;
  const row = inMedia ? media : current.closest(".dwb-deck-links");
  const buttons = row ? Array.from(row.querySelectorAll<HTMLElement>(controls)) : [current];
  const neighbor = buttons[buttons.indexOf(current) + step];
  if (neighbor) return neighbor;
  if (inMedia && step === 1) return synopsis.querySelector<HTMLElement>(controls);
  if (!inMedia && step === -1) {
    const player = media.querySelectorAll<HTMLElement>(controls);
    return player[player.length - 1] ?? null;
  }
  return current;
}

export function verticalTarget(root: HTMLElement, source: EventTarget | null, step: -1 | 1) {
  const current = currentControl(root, source);
  if (!current) return null;
  const columns = overviewColumns(root);
  const skip = columns?.media.contains(current) ? columns.synopsis : columns?.media;

  const rows: HTMLElement[][] = [];
  let lastGroup: Element | null = null;
  let lastTop = 0;
  for (const el of root.querySelectorAll<HTMLElement>(controls)) {
    if (skip?.contains(el) || !available(el)) continue;
    const group = el.closest(groups);
    const { top, height } = el.getBoundingClientRect();
    if (!group || group !== lastGroup || Math.abs(top - lastTop) > height / 2) {
      rows.push([]);
      lastTop = top;
    }
    rows[rows.length - 1].push(el);
    lastGroup = group;
  }
  const i = rows.findIndex(row => row.includes(current));
  if (i < 0) return null;
  const adjacent = rows[i + step];
  if (!adjacent) return current;
  const selected = adjacent.find(el => el.classList.contains("is-selected"));
  if (selected) return selected;
  const center = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return rect.left + rect.width / 2;
  };
  const x = center(current);
  return adjacent.reduce((a, b) => Math.abs(center(b) - x) < Math.abs(center(a) - x) ? b : a);
}

export function isInDetailTabs(root: HTMLElement, source: EventTarget | null): boolean {
  const current = currentControl(root, source);
  return !!current?.closest?.(".dwb-detail-tabs, .dwb-price-panel");
}

export function scrollLongControl(root: HTMLElement, source: EventTarget | null, step: -1 | 1): boolean {
  const current = currentControl(root, source);
  if (!current || !current.matches?.(".dwb-review-card")) return false;
  const content = root.querySelector?.<HTMLElement>(".dwb-details-content");
  if (!content || typeof content.getBoundingClientRect !== "function" || typeof current.getBoundingClientRect !== "function") {
    return false;
  }
  const maxScroll = (content.scrollHeight ?? 0) - (content.clientHeight ?? 0);
  if (maxScroll <= 1) return false;
  const box = content.getBoundingClientRect();
  const rect = current.getBoundingClientRect();
  const stride = Math.max(80, Math.round((content.clientHeight || box.height || 300) * 0.65));
  if (step === 1 && rect.bottom > box.bottom + 8 && content.scrollTop < maxScroll - 1) {
    const remaining = rect.bottom - box.bottom + 12;
    content.scrollTop = Math.min(maxScroll, content.scrollTop + Math.min(remaining, stride));
    return true;
  }
  if (step === -1 && rect.top < box.top - 8 && content.scrollTop > 1) {
    const remaining = box.top - rect.top + 12;
    content.scrollTop = Math.max(0, content.scrollTop - Math.min(remaining, stride));
    return true;
  }
  return false;
}

export function revealControl(root: HTMLElement, target: HTMLElement, _activateTab = false) {
  const content = root.querySelector<HTMLElement>(".dwb-details-content");
  const tabs = target.closest(".dwb-detail-tabs");
  if (tabs) {
    if (content && typeof content.getBoundingClientRect === "function" && typeof tabs.getBoundingClientRect === "function") {
      const box = content.getBoundingClientRect();
      const rect = tabs.getBoundingClientRect();
      if (rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1) return;
    }
    tabs.scrollIntoView({ block: "nearest", inline: "nearest" });
  } else if (target.closest(".dwb-detail-info")) {
    root.scrollTop = 0;
    if (content) content.scrollTop = 0;
  } else {
    const overview = target.closest(".dwb-showcase");
    if (content && overview && overview.clientHeight <= content.clientHeight) content.scrollTop = 0;
    const tallCard = target.matches?.(".dwb-review-card") && content &&
      typeof target.getBoundingClientRect === "function" && content.clientHeight > 0 &&
      target.getBoundingClientRect().height > content.clientHeight;
    target.scrollIntoView({ block: tallCard ? "start" : "nearest", inline: "nearest" });
  }
}
