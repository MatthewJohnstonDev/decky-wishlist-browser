import { CARD_CSS } from "./GameCard";

export const PAGE_CSS = `
  .dwb-card {
    background: rgba(24, 34, 48, 0.92);
    border: 2px solid rgba(255, 255, 255, 0.08);
    border-radius: 10px;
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
    border-color: #66c0f4 !important;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(102, 192, 244, 0.35);
    outline: none;
  }
  ${CARD_CSS}
  .dwb-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 13px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    background: rgba(255, 255, 255, 0.08);
    color: #c6d4df;
    border: 2px solid transparent;
    cursor: pointer;
    user-select: none;
  }
  .dwb-chip.dwb-secondary { background: transparent; color: #b3c7d7; }
  .dwb-chip.dwb-secondary:is(.dwb-focused,.gpfocus,:hover) { color: white; background: #ffffff18; }
  .dwb-chip.dwb-chip-active {
    background: rgba(102, 192, 244, 0.22);
    color: #ffffff;
    border-color: rgba(102, 192, 244, 0.65);
  }
  .dwb-chip.dwb-focused,
  .dwb-chip.gpfocus {
    border-color: #ffffff !important;
    box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.5);
    outline: none;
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
    background: rgba(102, 192, 244, 0.16);
    color: #d7eeff;
    border: 1.5px solid rgba(102, 192, 244, 0.45);
    cursor: pointer;
    user-select: none;
  }
  .dwb-active-tag.dwb-active-tag-clear {
    background: rgba(255, 255, 255, 0.08);
    color: #c6d4df;
    border-color: rgba(255, 255, 255, 0.14);
  }
  .dwb-active-tag.dwb-focused,
  .dwb-active-tag.gpfocus {
    border-color: #ffffff !important;
    box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.5);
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
    background: #66c0f4;
    color: #0d1622;
    box-sizing: border-box;
  }
  /* Two lines of counters fit within the header, even during metadata scans. */
  .dwb-summary {
    min-width: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    font-size: 12px;
    line-height: 16px;
    color: #c6d4df;
    background: rgba(255,255,255,0.07);
    padding: 0 10px;
    border-block: 4px solid transparent;
    border-radius: 12px;
  }
  .dwb-summary:has(.dwb-scan-status) { display: block; }
  .dwb-scan-status { display: block; color: #8dd4ff; }
  .dwb-tab-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding-inline: 9px;
    box-sizing: border-box;
  }
  .dwb-tab-group {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
  }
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
    color: #c6d4df;
    font-size: 12px;
    font-weight: 700;
    line-height: 1.1;
    user-select: none;
    pointer-events: none;
  }
  .dwb-bumper-hint { min-width: 0; padding: 0 4px; font-size: 10px; border-radius: 4px; margin-left: 4px; }
  .dwb-chip:is(.dwb-focused,.gpfocus) .dwb-bumper-hint { background: #fff; color: #142434; }
  .dwb-settings-button-label {
    display: inline-flex; align-items: center; gap: 6px; vertical-align: middle; line-height: 1;
  }
  .dwb-settings-button-label .dwb-bumper-hint {
    margin: 0; padding: 0; width: 17px; height: 17px; line-height: 1; color: inherit;
  }
  .dwb-bumper:last-child:not(.dwb-bumper-hint) { border-radius: 4px 10px 4px 4px; }
  .dwb-back-to-top {
    position: absolute; right: 28px; bottom: 64px; z-index: 5;
    display: inline-flex; align-items: center; gap: 6px;
    padding: 8px 12px 8px 14px; border: 1px solid rgba(102, 192, 244, 0.45); border-radius: 999px;
    background: rgba(23, 38, 54, 0.94); color: #ffffff; font: inherit; font-size: 14px; font-weight: 600;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5); cursor: pointer;
  }
  .dwb-back-to-top:hover { background: #2a475e; border-color: #66c0f4; }
  @media (max-width: 1120px) {
    .dwb-tab-bar { flex-wrap: wrap; }
    .dwb-tab-bar .dwb-tab-group { flex-wrap: wrap; }
  }
  .dwb-tab-bar .dwb-chip {
    padding: 7px 10px;
    font-size: 12px;
    gap: 5px;
  }
  .dwb-subtab-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    background: rgba(0, 0, 0, 0.22);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
    padding: 5px 8px;
  }
  .dwb-subtab-bar .dwb-chip {
    padding: 5px 10px;
    font-size: 11.5px;
    gap: 5px;
  }
  .dwb-feed-bar {
    margin-bottom: 8px;
    justify-content: center;
    gap: 5px;
  }
  .dwb-subtab-items { display:flex; gap:inherit; flex:1; min-width:0; overflow-x:auto; scrollbar-width:none; padding:3px; }
  .dwb-feed-bar .dwb-chip { flex:1 0 auto; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; justify-content:center; }
  @media (max-width: 800px) {
    .dwb-feed-bar .dwb-chip { padding: 5px 6px; }
    .dwb-feed-bar { gap: 3px; }
  }
  .dwb-deals-tabs {
    display: flex !important;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
    background: rgba(0, 0, 0, 0.24);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
  }
  .dwb-deals-tab-list {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 2px;
  }
  .dwb-deals-tab {
    flex: 1 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 7px 12px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.2;
    white-space: nowrap;
    color: #a9bfd2;
    background: transparent;
    border: 2px solid transparent;
    cursor: pointer;
    user-select: none;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .dwb-deals-tab.is-active {
    background: rgba(102, 192, 244, 0.22);
    border-color: rgba(102, 192, 244, 0.6);
    color: #ffffff;
  }
  .dwb-deals-tab.dwb-focused,
  .dwb-deals-tab.gpfocus {
    border-color: #ffffff !important;
    box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.5);
    outline: none;
  }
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
