import { CARD_CSS } from "./GameCard";
import { THEME_ROOT } from "./theme";

export const PAGE_CSS = `
  ${THEME_ROOT}
  .dwb-page {
    background: linear-gradient(180deg, #131b26 0%, #0d1219 100%);
    color: var(--dwb-text);
  }
  .dwb-card {
    background: var(--dwb-surface);
    border: 2px solid var(--dwb-line);
    border-radius: var(--dwb-radius-lg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-width: 0;
    box-sizing: border-box;
    contain: layout style;
    transition: transform 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
    cursor: pointer;
  }
  .dwb-card.dwb-focused,
  .dwb-card.gpfocus {
    transform: translateY(-2px) scale(1.015);
    border-color: var(--dwb-accent-solid) !important;
    box-shadow: 0 8px 24px rgba(var(--dwb-black), 0.55), 0 0 0 2px rgba(var(--dwb-accent), 0.35);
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
  .dwb-chip.dwb-secondary { background: transparent; color: #b3c7d7; }
  .dwb-chip.dwb-secondary:is(.dwb-focused,.gpfocus) { color: var(--dwb-text); background: rgba(var(--dwb-white), 0.1); }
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
  .dwb-fire { color: #ff9f43; }
  .dwb-tab-count {
    min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box;
    display: inline-flex; align-items: center; justify-content: center;
    border-radius: 999px; background: var(--dwb-link); color: var(--dwb-text);
    font-size: 11px; font-weight: 800;
  }
  .dwb-active-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: 5px;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    background: rgba(var(--dwb-accent), 0.16);
    color: #d7eeff;
    border: 1.5px solid rgba(var(--dwb-accent), 0.45);
    cursor: pointer;
    user-select: none;
  }
  .dwb-active-tag.dwb-active-tag-clear {
    background: rgba(var(--dwb-white), 0.08);
    color: var(--dwb-text-soft);
    border-color: var(--dwb-line-strong);
  }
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

  /* 1. Tabs, Back, Settings and Refresh */
  .dwb-tab-bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--dwb-space-2);
    margin-bottom: var(--dwb-space-2);
  }
  .dwb-tab-group {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
  }
  .dwb-main-tabs { flex: 1; }
  @media (max-width: 1120px) {
    .dwb-tab-group { flex-wrap: wrap; }
  }
  .dwb-tab-bar .dwb-chip {
    padding: 7px 10px;
    font-size: 12px;
    gap: 5px;
  }
  .dwb-page .dwb-tab-bar :is(.dwb-icon-button, .dwb-header-button) {
    width: auto !important;
    min-width: 0 !important;
    height: 34px;
    padding: 0 12px !important;
    display: inline-flex !important;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: none;
  }
  .dwb-page .dwb-tab-bar .dwb-icon-button { width: 36px !important; padding: 0 !important; }

  /* 2. Sections of the current tab */
  .dwb-subtab-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--dwb-space-2);
    background: rgba(var(--dwb-black), 0.22);
    border: 1px solid var(--dwb-line);
    border-radius: var(--dwb-radius-md);
    padding: 5px 8px;
  }
  .dwb-subtab-bar .dwb-chip {
    padding: 5px 10px;
    font-size: 11.5px;
    gap: 5px;
  }
  .dwb-feed-bar {
    margin-bottom: var(--dwb-space-2);
    justify-content: center;
    gap: 5px;
  }
  .dwb-subtab-items { display:flex; gap:inherit; flex:1; min-width:0; overflow-x:auto; scrollbar-width:none; padding:3px; }
  .dwb-feed-bar .dwb-chip { flex:1 0 auto; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; justify-content:center; }
  @media (max-width: 800px) {
    .dwb-feed-bar .dwb-chip { padding: 5px 6px; }
    .dwb-feed-bar { gap: 3px; }
  }

  /* 3. What the list shows, active filters and tools */
  .dwb-list-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--dwb-space-2) var(--dwb-space-3);
    min-height: 32px;
    margin-bottom: var(--dwb-space-3);
  }
  .dwb-list-info {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex: 1 1 260px;
    min-width: 0;
  }
  .dwb-tools { flex: none; margin-left: auto; }
  .dwb-tools .dwb-chip { padding: 7px 10px; font-size: 12px; gap: 5px; }
  .dwb-search-chip { max-width: 140px; }
  .dwb-chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Counters wrap to two lines at most, even during metadata scans. */
  .dwb-summary {
    min-width: 0;
    margin-right: 6px;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    font-size: 12.5px;
    line-height: 16px;
    color: var(--dwb-text-soft);
  }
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
  .dwb-chip:is(.dwb-focused,.gpfocus) .dwb-bumper-hint { background: var(--dwb-text); color: var(--dwb-ink); }
  .dwb-bumper:last-child:not(.dwb-bumper-hint) { border-radius: 4px 10px 4px 4px; }
  .dwb-bumper.is-key, .dwb-bumper.is-key:last-child { border-radius: var(--dwb-radius-sm); font-size: 11px; }
  .dwb-settings-button-label {
    display: inline-flex; align-items: center; gap: 6px; vertical-align: middle; line-height: 1;
  }
  .dwb-settings-button-label .dwb-bumper-hint {
    margin: 0; padding: 0 3px; min-width: 17px; height: 17px; line-height: 1; color: inherit;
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
  :root[data-dwb-input=pointer] .dwb-card:hover { border-color: rgba(var(--dwb-accent), 0.75); }
  :root[data-dwb-input=pointer] :is(.dwb-chip, .dwb-active-tag):hover { border-color: rgba(var(--dwb-white), 0.55); color: var(--dwb-text); }
  :root[data-dwb-input=pointer] .dwb-chip.dwb-secondary:hover { background: rgba(var(--dwb-white), 0.1); }

  .dwb-sort-dropdown {
    width: 185px;
    min-width: 160px;
    max-width: 185px;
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
    font-size: 12px !important;
    white-space: nowrap !important;
    overflow: hidden !important;
  }
  .dwb-page .dcc-overlay,
  .dwb-card .dcc-overlay {
    display: none !important;
  }
`;
