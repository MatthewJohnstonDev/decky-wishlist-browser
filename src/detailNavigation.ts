// DOM order stays stable even while the offers scroll behind the pinned controls.
// Only compare positions within a horizontal group (history controls can wrap).
const controls = "button, .DialogButton, [role=button], .dwb-detail-tab, .dwb-about, .dwb-retail-row:not(.dwb-kicker)";
const groups = ".dwb-media-controls, .dwb-deck-links, .dwb-detail-nav, .dwb-detail-tabs, .dwb-history-controls, .dwb-history-cursor, .dwb-detail-actions";

export function verticalTarget(root: HTMLElement, source: EventTarget | null, step: -1 | 1) {
  const origin = (source as Element | null)?.closest?.<HTMLElement>(controls);
  const current = origin && root.contains(origin) ? origin :
    root.querySelector<HTMLElement>(".dwb-highlight, .gpfocus:is(button, .DialogButton, [role=button])") ??
    root.ownerDocument.activeElement?.closest<HTMLElement>(controls);
  if (!current || !root.contains(current)) return null;

  const rows: HTMLElement[][] = [];
  let lastGroup: Element | null = null;
  let lastTop = 0;
  for (const el of root.querySelectorAll<HTMLElement>(controls)) {
    if (el.matches(":disabled, [aria-disabled=true], .Disabled") || !el.getClientRects().length) continue;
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

export function revealControl(root: HTMLElement, target: HTMLElement) {
  const content = root.querySelector<HTMLElement>(".dwb-details-content");
  if (target.closest(".dwb-detail-tabs, .dwb-detail-nav")) {
    root.scrollTop = 0;
    if (content) content.scrollTop = 0;
  } else {
    if (content && target.closest(".dwb-detail-actions")) content.scrollTop = content.scrollHeight;
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
