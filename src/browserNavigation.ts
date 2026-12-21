// Steam moves down to whatever sits nearest below. From the tab bar, go to the selected section,
// then any active filter, then the first game, instead of landing on an arbitrary toolbar control.
export function browserDownOrRight(browser: HTMLElement, source: EventTarget | null, down: boolean) {
  const control = "button, .DialogButton, [role=button], .dwb-chip";
  const origin = (source as Element | null)?.closest?.<HTMLElement>(control);
  const current = origin && browser.contains(origin) ? origin :
    browser.querySelector<HTMLElement>(".dwb-focused, .gpfocus:is(button, .DialogButton, [role=button])") ??
    browser.ownerDocument.activeElement?.closest<HTMLElement>(control);
  if (!down || !current || !browser.contains(current)) return null;
  const bar = browser.querySelector(".dwb-tab-bar");
  const tabs = browser.querySelector(".dwb-main-tabs");
  // The tab chips and the Back button before them. Settings and Refresh keep Steam's choice.
  const leading = !!tabs?.contains(current) || (!!bar?.contains(current) && current === bar.querySelector(control));
  if (!leading) return null;
  return browser.querySelector<HTMLElement>(".dwb-subtab-bar .dwb-chip-active") ??
    browser.querySelector<HTMLElement>(".dwb-active-tag") ??
    browser.querySelector<HTMLElement>(".dwb-card");
}
