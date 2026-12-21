import { updateSession } from "./browserSession";
import React, { type ReactNode } from "react";
import { DialogButton, Dropdown, Focusable, NavEntryPositionPreferences, Spinner } from "@decky/ui";
import { FaArrowLeft, FaCalendarAlt, FaDice, FaFolder, FaFilter, FaFire, FaHeart, FaLock, FaSearch,
  FaSlidersH, FaSync, FaTag, FaTimes } from "react-icons/fa";
import { NEW_DEALS_FILTERS, normalizeNewDealsFilter } from "./changes";
import { DISCOVER_FEEDS, DISCOVER_ORDERS } from "./HotDealsTab";
import { ButtonHint } from "./inputMode";
import type { BrowserTab, CalendarSubTab, DiscoverOrder, HotDealsSortMode, NewDealsFilterMode, SortMode } from "./types";
import { uiStateCache } from "./uiStateCache";
import type { ActiveFilterKey } from "./utils";

export const SORT_OPTIONS: { data: SortMode; label: string }[] = [
  { data: "discount", label: "Sort: Discount" },
  { data: "savings", label: "Sort: Savings" },
  { data: "priority", label: "Sort: Priority" },
  { data: "price_asc", label: "Sort: Price (Low → High)" },
  { data: "best_buys", label: "Sort: Best Buys" },
  { data: "ending_soon", label: "Sort: Ending Soon" },
  { data: "deal_score", label: "Sort: Best vs All-time Low" },
  { data: "reviews", label: "Sort: Highest Rated" },
  { data: "metacritic", label: "Sort: Metacritic" },
  { data: "hltb_asc", label: "Sort: Shortest (HLTB)" },
  { data: "release_date", label: "Sort: Newest Releases" },
  { data: "release_date_asc", label: "Sort: Oldest Releases" },
  { data: "date_added", label: "Sort: Date Added" },
];

const MAIN_TABS: { id: BrowserTab; label: string; icon: typeof FaHeart }[] = [
  { id: "wishlist", label: "Wishlist", icon: FaHeart },
  { id: "new_deals", label: "New Deals", icon: FaTag },
  { id: "hot_deals", label: "Discover", icon: FaFire },
  { id: "calendar", label: "Calendar", icon: FaCalendarAlt },
];

/** The tabs LB / RB step through. A read-only wishlist has no deal history, so no New Deals. */
export function browserTabs(readOnly = false): BrowserTab[] {
  return MAIN_TABS.map(tab => tab.id).filter(id => !readOnly || id !== "new_deals");
}

interface Props {
  unseen: number;
  readOnly?: boolean;
  activeTab: BrowserTab;
  setActiveTab: (tab: BrowserTab) => void;
  onBack: () => void;
  openSettings: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  refreshDisabled: boolean;
  summary?: ReactNode;
  collections: { id: string; name: string }[];
  activeCollection?: string;
  chooseCollection: (id?: string) => void;
  newDealsFilter?: NewDealsFilterMode;
  newDealsCounts?: Partial<Record<NewDealsFilterMode, number>>;
  chooseNewDealsFilter: (mode: NewDealsFilterMode) => void;
  calendarSubTab: CalendarSubTab;
  setCalendarSubTab: (tab: CalendarSubTab) => void;
  itadConfigured: boolean;
  recentCount: number;
  unreleasedCount: number;
  currentSearchQuery: string;
  currentModalFilterCount: number;
  currentHasAnyFilters: boolean;
  currentActiveTags: { key: ActiveFilterKey; label: string }[];
  handleOpenSearch: () => void;
  handleOpenFilters: () => void;
  openCollections: () => void;
  pickRandom: () => void;
  handleRemoveFilterTag: (key: ActiveFilterKey) => void;
  reset: () => void;
  clearSearch: () => void;
  sortMode: SortMode;
  setSortMode: (sort: SortMode) => void;
  order: DiscoverOrder;
  setOrder: (order: DiscoverOrder) => void;
  hotDealsSort: HotDealsSortMode;
  setHotDealsSort: (sort: HotDealsSortMode) => void;
}

/**
 * The browser's three bars, from the outside in:
 * 1. LB / RB tabs, with Back, Settings and Refresh.
 * 2. LT / RT sections of the current tab: collections, deal filters, Discover feeds or calendar views.
 * 3. What the list shows, any active filters, and the tools that change it.
 */
export function BrowserToolbar({
  unseen, readOnly, activeTab, setActiveTab, onBack, openSettings, onRefresh, refreshing, refreshDisabled, summary,
  collections, activeCollection, chooseCollection, newDealsFilter, newDealsCounts, chooseNewDealsFilter,
  calendarSubTab, setCalendarSubTab, itadConfigured, recentCount, unreleasedCount,
  currentSearchQuery, currentModalFilterCount,
  currentHasAnyFilters, currentActiveTags, handleOpenSearch, handleOpenFilters, openCollections,
  pickRandom, handleRemoveFilterTag, reset, clearSearch, sortMode, setSortMode, order, setOrder, hotDealsSort, setHotDealsSort,
}: Props) {
  const tabs = browserTabs(readOnly);
  const filter = normalizeNewDealsFilter(newDealsFilter);
  const subtabs = activeTab === "hot_deals"
    ? DISCOVER_FEEDS.map(({ data, label }) => ({ id: data, label: !itadConfigured && data !== "popular" && data !== "trending"
        ? <><FaLock size={10} aria-label="Requires IsThereAnyDeal" />{label}</> : label, active: hotDealsSort === data, select: () => setHotDealsSort(data) }))
    : activeTab === "calendar"
      ? (["upcoming", "recent"] as const).map(id => ({
          id, label: id === "upcoming" ? "Upcoming (" + unreleasedCount + ")" : "Recent · Last 30 Days (" + recentCount + ")",
          active: calendarSubTab === id, select: () => setCalendarSubTab(id),
        }))
      : activeTab === "new_deals"
        ? NEW_DEALS_FILTERS.map(({ mode, label }) => ({
            id: mode, label: label + (newDealsCounts?.[mode] != null ? " (" + newDealsCounts[mode] + ")" : ""),
            active: filter === mode, select: () => chooseNewDealsFilter(mode),
          }))
        : [
            { id: "", label: "All", active: (activeCollection ?? "") === "", select: () => chooseCollection(undefined) },
            ...collections.map(({ id, name }) => ({
              id, label: name, active: activeCollection === id, select: () => chooseCollection(id),
            })),
          ];
  const tools = activeTab === "wishlist" || activeTab === "hot_deals";
  return (
    <>
      <Focusable
        className="dwb-tab-bar"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      >
        <DialogButton className="dwb-icon-button" aria-label="Back" onOKActionDescription="Back" onClick={onBack}>
          <FaArrowLeft size={13} aria-hidden="true" />
        </DialogButton>
        <div className="dwb-tab-group dwb-main-tabs">
          <ButtonHint button="LB" className="dwb-bumper" label="Previous tab" />
          {tabs.map(id => {
            const { label, icon: Icon } = MAIN_TABS.find(tab => tab.id === id)!;
            const active = activeTab === id;
            return (
              <Focusable key={id}
                className={`dwb-chip ${active ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={() => setActiveTab(id)}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={11} className={id === "hot_deals" && active ? "dwb-fire" : undefined} aria-hidden="true" />
                {label}
                {id === "new_deals" && unseen > 0 && <span className="dwb-tab-count" aria-label={unseen + " new"}>{unseen}</span>}
              </Focusable>
            );
          })}
          <ButtonHint button="RB" className="dwb-bumper" label="Next tab" />
        </div>
        <div className="dwb-tab-group dwb-tab-actions">
          <DialogButton className="dwb-header-button" onClick={openSettings}>
            <span className="dwb-settings-button-label">
              <FaSlidersH size={12} aria-hidden="true" /> Settings <ButtonHint button="Y" />
            </span>
          </DialogButton>
          <DialogButton className="dwb-icon-button" onClick={onRefresh} disabled={refreshDisabled}
            aria-label="Refresh" onOKActionDescription="Refresh">
            {refreshing ? <Spinner style={{ width: 14, height: 14 }} /> : <FaSync size={13} aria-hidden="true" />}
          </DialogButton>
        </div>
      </Focusable>

      {subtabs.length > 1 && (
        <Focusable className="dwb-subtab-bar dwb-feed-bar" flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}>
          <ButtonHint button="LT" className="dwb-bumper" label="Previous section" />
          <div className="dwb-subtab-items">
            {subtabs.map(({ id, label, active, select }) =>
              <Focusable key={id} className={"dwb-chip" + (active ? " dwb-chip-active" : "")}
                focusClassName="dwb-focused" onActivate={select} onClick={select} aria-pressed={active}
                onGamepadFocus={e => (e.currentTarget as HTMLElement | null)?.scrollIntoView({ block: "nearest", inline: "nearest" })}>
                {label}
              </Focusable>)}
          </div>
          <ButtonHint button="RT" className="dwb-bumper" label="Next section" />
        </Focusable>
      )}

      <Focusable
        className="dwb-list-bar"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      >
        <div className="dwb-list-info">
          {summary && <span className="dwb-summary">{summary}</span>}
          {tools && currentHasAnyFilters && <>
            {currentSearchQuery && (
              <Focusable className="dwb-active-tag" focusClassName="dwb-focused"
                aria-label={"Clear search " + currentSearchQuery} onActivate={clearSearch} onClick={clearSearch}>
                <span>&ldquo;{currentSearchQuery}&rdquo;</span>
                <FaTimes size={9} aria-hidden="true" />
              </Focusable>
            )}
            {currentActiveTags.map((tag) => (
              <Focusable key={tag.key} className="dwb-active-tag" focusClassName="dwb-focused"
                aria-label={"Remove filter " + tag.label}
                onActivate={() => handleRemoveFilterTag(tag.key)} onClick={() => handleRemoveFilterTag(tag.key)}>
                <span>{tag.label}</span>
                <FaTimes size={9} aria-hidden="true" />
              </Focusable>
            ))}
            <Focusable className="dwb-active-tag dwb-active-tag-clear" focusClassName="dwb-focused"
              onActivate={reset} onClick={reset}>
              Clear All
            </Focusable>
          </>}
        </div>

        {tools && (
          <div className="dwb-tab-group dwb-tools">
            <Focusable
              className={`dwb-chip dwb-search-chip ${currentSearchQuery ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={handleOpenSearch}
              onClick={handleOpenSearch}
            >
              <FaSearch size={11} aria-hidden="true" />
              <span className="dwb-chip-text">{currentSearchQuery ? `"${currentSearchQuery}"` : "Search"}</span>
              <ButtonHint button="L3" />
            </Focusable>

            <Focusable
              className={`dwb-chip ${currentModalFilterCount > 0 ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={handleOpenFilters}
              onClick={handleOpenFilters}
            >
              <FaFilter size={11} aria-hidden="true" />
              <span>Filters</span>
              <ButtonHint button="R3" />
              {currentModalFilterCount > 0 && (
                <span className="dwb-filter-badge">{currentModalFilterCount}</span>
              )}
            </Focusable>

            <Focusable className="dwb-chip dwb-secondary" focusClassName="dwb-focused"
              onActivate={() => openCollections()} onClick={() => openCollections()}>
              <FaFolder size={12} aria-hidden="true" /> {activeTab === "wishlist" ? "Collections" : "Presets"} <ButtonHint button="X" />
            </Focusable>
            <div className="dwb-sort-dropdown">
              {activeTab === "hot_deals" ? (
                <Dropdown
                  key="hot-deals-sort"
                  rgOptions={DISCOVER_ORDERS}
                  selectedOption={order}
                  onChange={(opt) => {
                    if (opt?.data && opt.data !== order) {
                      uiStateCache.hotDealsScrollTop = 0;
                      uiStateCache.hotDealsLastAppId = null;
                      setOrder(opt.data as DiscoverOrder);
                    }
                  }}
                />
              ) : (
                <Dropdown
                  key="wishlist-sort"
                  rgOptions={SORT_OPTIONS}
                  selectedOption={sortMode}
                  onChange={(opt) => {
                    if (opt?.data) {
                      updateSession({ sortCustomized: true });
                      setSortMode(opt.data as SortMode);
                    }
                  }}
                />
              )}
            </div>
            <Focusable className="dwb-chip dwb-secondary" focusClassName="dwb-focused"
              aria-label="Pick a random game" title="Pick a random game"
              onActivate={pickRandom} onClick={pickRandom} onOKActionDescription="Pick a random game">
              <FaDice size={16} aria-hidden="true" />
            </Focusable>
          </div>
        )}
      </Focusable>
    </>
  );
}
