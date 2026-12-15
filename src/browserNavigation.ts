// The Back button and Settings sit in different Steam navigation groups.
// Bridge that boundary, leaving the other header controls and grid to Steam.
export function browserDownOrRight(browser: HTMLElement, source: EventTarget | null, down: boolean) {
  const control = "button, .DialogButton, [role=button], .dwb-chip";
  const origin = (source as Element | null)?.closest?.<HTMLElement>(control);
  const current = origin && browser.contains(origin) ? origin :
    browser.querySelector<HTMLElement>(".dwb-focused, .gpfocus:is(button, .DialogButton, [role=button])") ??
    browser.ownerDocument.activeElement?.closest<HTMLElement>(control);
  if (!current || !browser.contains(current)) return null;
  const header = browser.querySelector(".dwb-browser-header");
  if (header?.contains(current)) {
    const buttons = header.querySelectorAll<HTMLElement>("button, .DialogButton, [role=button]");
    if (current !== buttons[0]) return null;
    return down ? browser.querySelector<HTMLElement>(".dwb-tab-bar .dwb-tab-group:first-child .dwb-chip-active")
      : buttons[1] ?? null;
  }
  if (down && current.matches(".dwb-subtab-bar .dwb-chip")) {
    return browser.querySelector<HTMLElement>(".dwb-deals-tabs .dwb-deals-tab.is-active");
  }
  if (!down || !current.matches(".dwb-tab-bar .dwb-tab-group:first-child .dwb-chip")) return null;
  return browser.querySelector<HTMLElement>(".dwb-subtab-bar .dwb-chip-active") ??
    browser.querySelector<HTMLElement>(".dwb-active-tag") ??
    browser.querySelector<HTMLElement>(".dwb-card");
}
