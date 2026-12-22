import { CARD_CSS } from "./GameCard";
import { THEME_ROOT } from "./theme";

export const PAGE_CSS = `
  ${THEME_ROOT}
  .dwb-page {
    /* One pixel of the 1280 x 720 design, so the browser keeps its proportions on every screen. */
    --dwb-u: clamp(.667px, min(calc(100vw / 1280), calc(100vh / 720)), 3px);
    background: linear-gradient(180deg, #17222f 0%, #0e141c 100%);
    color: var(--dwb-text);
  }
  .dwb-card {
    background: #1f2d3c;
    border-radius: 7px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-width: 0;
    box-sizing: border-box;
    contain: layout style;
    transition: background-color 0.14s ease, box-shadow 0.14s ease;
    cursor: pointer;
  }
  .dwb-card.dwb-focused,
  .dwb-card.gpfocus {
    background: #2b5069;
    box-shadow: 0 0 0 3px var(--dwb-text), 0 8px 24px rgba(var(--dwb-black), 0.6);
    outline: none;
  }
  ${CARD_CSS}
  .dwb-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 13px;
    border-radius: var(--dwb-radius);
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    background: rgba(var(--dwb-white), 0.08);
    color: var(--dwb-text-soft);
    border: 2px solid transparent;
    cursor: pointer;
    user-select: none;
  }
  .dwb-chip.dwb-chip-active {
    background: rgba(var(--dwb-accent), 0.22);
    color: var(--dwb-text);
    border-color: rgba(var(--dwb-accent), 0.65);
  }
  .dwb-chip.dwb-focused,
  .dwb-chip.gpfocus {
    border-color: var(--dwb-text) !important;
    box-shadow: var(--dwb-focus-ring);
    outline: none;
  }
  .dwb-tab-count {
    min-width: 1.6em; height: 1.6em; padding: 0 .45em; box-sizing: border-box;
    display: inline-flex; align-items: center; justify-content: center;
    border-radius: 999px; background: var(--dwb-accent-solid); color: var(--dwb-ink);
    font-size: max(11px, calc(14 * var(--dwb-u))); font-weight: 800; letter-spacing: 0;
  }
  .dwb-active-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: 5px;
    font-size: max(11.5px, calc(15 * var(--dwb-u)));
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    max-width: calc(260 * var(--dwb-u));
    background: rgba(var(--dwb-accent), 0.18);
    color: #d7eeff;
    border: 1.5px solid transparent;
    cursor: pointer;
    user-select: none;
  }
  .dwb-active-tag.dwb-active-tag-clear {
    background: rgba(var(--dwb-white), 0.08);
    color: var(--dwb-text-soft);
  }
  .dwb-active-tag.is-excluded { background: rgba(var(--dwb-danger-rgb), .26); color: #ffdcdc; }
  .dwb-active-tag span { overflow: hidden; text-overflow: ellipsis; }
  .dwb-active-tag svg { flex: none; }
  .dwb-active-tag.dwb-focused,
  .dwb-active-tag.gpfocus {
    border-color: var(--dwb-text) !important;
    box-shadow: var(--dwb-focus-ring);
    outline: none;
  }
  .dwb-filter-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 800;
    background: var(--dwb-accent-solid);
    color: #0d1622;
    box-sizing: border-box;
  }

  /* 1. Tabs, Back, Settings and Refresh. Only the underline marks the selected tab. */
  .dwb-tab-bar {
    display: flex;
    align-items: stretch;
    gap: calc(16 * var(--dwb-u));
    min-height: calc(56 * var(--dwb-u));
    border-bottom: 1px solid var(--dwb-line);
  }
  .dwb-tab-group {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: calc(12 * var(--dwb-u));
    min-width: 0;
  }
  .dwb-main-tabs { flex: 1; gap: calc(22 * var(--dwb-u)); }
  .dwb-main-tabs .dwb-chip {
    position: relative;
    align-self: stretch;
    padding: 0 calc(6 * var(--dwb-u));
    gap: calc(9 * var(--dwb-u));
    font-size: calc(21 * var(--dwb-u));
    letter-spacing: -.01em;
    background: none;
    color: var(--dwb-text-muted);
    border-radius: 4px;
  }
  .dwb-main-tabs .dwb-chip-active { color: var(--dwb-text); border-color: transparent; }
  .dwb-main-tabs .dwb-chip-active::after {
    content: ""; position: absolute; left: 0; right: 0; bottom: -3px; height: 3px;
    background: var(--dwb-accent-solid); border-radius: 2px 2px 0 0;
  }
  .dwb-page .dwb-tab-bar :is(.dwb-icon-button, .dwb-header-button) {
    width: auto !important;
    min-width: 0 !important;
    height: calc(38 * var(--dwb-u));
    margin: 0 !important;
    padding: 0 calc(10 * var(--dwb-u)) !important;
    display: inline-flex !important;
    align-items: center;
    align-self: center;
    justify-content: center;
    flex: none;
    font-size: max(12px, calc(17 * var(--dwb-u))) !important;
  }
  .dwb-page .dwb-tab-bar :is(.dwb-icon-button, .dwb-header-button):not(.gpfocus):not(:hover) {
    background: transparent !important;
    color: var(--dwb-text-soft) !important;
  }

  /* 2. Sections of the current tab: plain text, so they rank below the tabs */
  .dwb-subtab-bar {
    display: flex;
    align-items: center;
    gap: calc(16 * var(--dwb-u));
    min-height: calc(42 * var(--dwb-u));
  }
  .dwb-subtab-bar:not(:has(+ .dwb-list-bar)) { margin-bottom: 8px; }
  .dwb-subtab-items {
    display: flex; gap: calc(12 * var(--dwb-u)); min-width: 0; padding: 3px;
    overflow-x: auto; scrollbar-width: none;
  }
  .dwb-subtab-bar .dwb-chip {
    padding: calc(4 * var(--dwb-u)) calc(6 * var(--dwb-u));
    gap: .4em;
    font-size: max(11.5px, calc(16.5 * var(--dwb-u)));
    background: none;
    color: var(--dwb-text-muted);
    border-radius: 4px;
  }
  .dwb-subtab-bar .dwb-chip-active { color: var(--dwb-text); font-weight: 750; border-color: transparent; }
  .dwb-subtab-bar small { font-size: .86em; opacity: .8; }
  .dwb-subtab-bar .dwb-chip-active small { color: var(--dwb-accent-solid); opacity: 1; }

  /* 3. What the list shows, active filters and tools */
  .dwb-list-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: calc(6 * var(--dwb-u)) calc(16 * var(--dwb-u));
    min-height: calc(40 * var(--dwb-u));
    margin-bottom: 10px;
  }
  .dwb-list-info {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex: 1 1 260px;
    min-width: 0;
  }
  .dwb-tools { flex: none; margin-left: auto; gap: calc(8 * var(--dwb-u)); }
  .dwb-tools .dwb-chip {
    padding: calc(6 * var(--dwb-u)) calc(7 * var(--dwb-u));
    gap: calc(8 * var(--dwb-u));
    font-size: max(12px, calc(17 * var(--dwb-u)));
    background: none;
    color: var(--dwb-text-soft);
  }
  .dwb-dice { font-size: 1.25em; }
  @media (max-width: 620px) {
    .dwb-tab-bar, .dwb-tools { flex-wrap: wrap; }
  }
  /* Counters wrap to two lines at most, even during metadata scans. */
  .dwb-summary {
    min-width: 0;
    margin-right: 6px;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    font-size: max(12px, calc(16 * var(--dwb-u)));
    line-height: 1.3;
    color: var(--dwb-text-soft);
  }
  .dwb-summary b { color: var(--dwb-text); }
  .dwb-summary-low { color: var(--dwb-gold); white-space: nowrap; }
  .dwb-summary:has(.dwb-scan-status) { display: block; }
  .dwb-scan-status { display: block; color: #8dd4ff; }

  /* Button and key glyphs. Steam keyboard keys use a keycap shape. */
  .dwb-bumper {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    min-width: 2.35em;
    box-sizing: border-box;
    padding: 2px 6px;
    border: 1.5px solid currentColor;
    border-radius: 10px 4px 4px 4px;
    color: var(--dwb-text-soft);
    font-size: 12px;
    font-weight: 700;
    line-height: 1.1;
    white-space: nowrap;
    user-select: none;
    pointer-events: none;
  }
  .dwb-bumper-hint { min-width: 0; padding: 0 4px; font-size: 10px; border-radius: var(--dwb-radius-sm); margin-left: 4px; }
  .dwb-page .dwb-bumper { font-size: max(10.5px, calc(12.5 * var(--dwb-u))); border-width: max(1px, calc(1.5 * var(--dwb-u))); }
  .dwb-page .dwb-bumper:is(.is-stick, .is-face) { margin: 0; line-height: 1.3; }
  .dwb-page .dwb-bumper.is-stick:not(.is-key) { border-radius: 999px; padding: 0 5px; }
  .dwb-page .dwb-bumper.is-face:not(.is-key) {
    width: 1.65em; height: 1.65em; padding: 0; border: 0; border-radius: 50%; line-height: 1;
    background: #dfe8f0; color: var(--dwb-ink); font-weight: 800;
  }
  .dwb-chip:is(.dwb-focused,.gpfocus) .dwb-bumper-hint { background: var(--dwb-text); color: var(--dwb-ink); }
  .dwb-bumper:last-child:not(.dwb-bumper-hint) { border-radius: 4px 10px 4px 4px; }
  .dwb-bumper.is-key, .dwb-bumper.is-key:last-child { border-radius: var(--dwb-radius-sm); font-size: 11px; }
  .dwb-settings-button-label {
    display: inline-flex; align-items: center; gap: .5em; vertical-align: middle; line-height: 1;
  }

  /* Messages and empty states */
  .dwb-notice {
    background: rgba(var(--dwb-accent), 0.1);
    border: 1px solid rgba(var(--dwb-accent), 0.3);
    border-radius: var(--dwb-radius-md);
    padding: 8px 14px;
    margin-bottom: var(--dwb-space-3);
    font-size: 12px;
    color: var(--dwb-text-soft);
  }
  .dwb-notice.is-error {
    background: rgba(var(--dwb-danger-rgb), 0.14);
    border-color: rgba(var(--dwb-danger-rgb), 0.4);
    color: var(--dwb-danger);
  }
  .dwb-loading {
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 80px 20px; gap: 14px; color: var(--dwb-text-soft);
  }
  .dwb-stale { display: flex; align-items: center; gap: 14px; font-size: max(13px, calc(15 * var(--dwb-u))); }
  .dwb-stale strong { flex: none; white-space: nowrap; }
  .dwb-stale span { flex: 1; min-width: 0; }
  .dwb-stale button { flex: none; width: auto; min-width: 0; padding: 8px 18px; }
  .dwb-empty.is-roomy { max-width: 620px; padding: var(--dwb-space-5); }
  .dwb-empty.is-roomy .dwb-empty-title { display: block; font-size: 19px; }
  .dwb-empty.is-roomy .dwb-empty-text { font-size: 15px; color: var(--dwb-text-soft); }
  .dwb-empty.is-roomy button { width: auto; min-width: 0; margin: 0 auto var(--dwb-space-3); padding: 10px 20px; }
  .dwb-empty.is-roomy small { display: block; font-size: 13px; color: var(--dwb-text-muted); }
  .dwb-empty {
    background: rgba(var(--dwb-white), 0.04);
    border: 1px solid rgba(var(--dwb-white), 0.1);
    border-radius: var(--dwb-radius-lg);
    padding: var(--dwb-space-5);
    max-width: 560px;
    margin: 40px auto;
    text-align: center;
    color: var(--dwb-text-soft);
  }
  .dwb-empty-title { font-size: 16px; font-weight: 700; margin-bottom: var(--dwb-space-2); color: var(--dwb-text); }
  .dwb-empty-text { font-size: 13px; color: var(--dwb-text-dim); margin-bottom: var(--dwb-space-4); line-height: 1.5; }

  .dwb-back-to-top {
    position: absolute; right: 28px; bottom: 64px; z-index: 5;
    display: inline-flex; align-items: center; gap: 6px;
    padding: 8px 14px; border: 1px solid rgba(var(--dwb-accent), 0.45); border-radius: 999px;
    background: var(--dwb-surface-raised); color: var(--dwb-text); font: inherit; font-size: 14px; font-weight: 600;
    box-shadow: 0 6px 18px rgba(var(--dwb-black), 0.5); cursor: pointer;
  }
  .dwb-back-to-top:hover { background: #2a475e; border-color: var(--dwb-accent-solid); }

  /* The scrollbar keeps its space at all times so cards never reflow,
     but only shows while a mouse or touch is in use. */
  .dwb-scroll { scrollbar-width: thin; scrollbar-color: transparent transparent; scrollbar-gutter: stable both-edges; }
  :root[data-dwb-input=pointer] .dwb-scroll { scrollbar-color: rgba(var(--dwb-accent), 0.5) rgba(var(--dwb-white), 0.05); }
  /* Steam only draws focus for controllers and keyboards, so give the mouse hover feedback. */
  :root[data-dwb-input=pointer] .dwb-card:hover { background: #274055; box-shadow: 0 0 0 2px rgba(var(--dwb-accent), 0.75); }
  :root[data-dwb-input=pointer] :is(.dwb-chip, .dwb-active-tag):hover { border-color: rgba(var(--dwb-white), 0.55); color: var(--dwb-text); }
  :root[data-dwb-input=pointer] :is(.dwb-tab-bar, .dwb-subtab-bar, .dwb-tools) .dwb-chip:hover { border-color: transparent; background: rgba(var(--dwb-white), 0.1); }

  .dwb-sort-dropdown {
    width: clamp(165px, calc(215 * var(--dwb-u)), 420px);
    flex-shrink: 0;
  }
  .dwb-sort-dropdown > div {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
  }
  .dwb-sort-dropdown button,
  .dwb-sort-dropdown [role="button"] {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
    padding-top: 6px !important;
    padding-bottom: 6px !important;
    font-size: max(12px, calc(16 * var(--dwb-u))) !important;
    white-space: nowrap !important;
    overflow: hidden !important;
  }
  .dwb-page .dcc-overlay,
  .dwb-card .dcc-overlay {
    display: none !important;
  }
`;
