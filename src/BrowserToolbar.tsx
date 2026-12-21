import { updateSession } from "./browserSession";
import React, { type ReactNode } from "react";
import { DialogButton, Dropdown, Focusable, NavEntryPositionPreferences, Spinner } from "@decky/ui";
import { FaArrowLeft, FaCog, FaDice, FaFolder, FaFilter, FaLock, FaSearch, FaSync, FaTimes } from "react-icons/fa";
import { NEW_DEALS_FILTERS, normalizeNewDealsFilter } from "./changes";
import { DISCOVER_FEEDS, DISCOVER_ORDERS } from "./HotDealsTab";
import { ButtonHint } from "./inputMode";
import type { BrowserTab, CalendarSubTab, DiscoverOrder, HotDealsSortMode, NewDealsFilterMode, SortMode } from "./types";
import { uiStateCache } from "./uiStateCache";
import type { ActiveFilterTag } from "./utils";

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

const MAIN_TABS: { id: BrowserTab; label: string }[] = [
  { id: "wishlist", label: "Wishlist" },
  { id: "new_deals", label: "New Deals" },
  { id: "hot_deals", label: "Discover" },
  { id: "calendar", label: "Calendar" },
];

const STICK_HINT = "dwb-bumper dwb-bumper-hint is-stick";
const FACE_HINT = "dwb-bumper dwb-bumper-hint is-face";
/** Active filters listed before the rest fold into "+N more", which opens Filters. */
const MAX_TAGS = 3;

const counted = (label: string, count?: number) =>
  count == null ? label : <>{label} <small>{count}</small></>;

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
  currentActiveTags: ActiveFilterTag[];
  handleOpenSearch: () => void;
  handleOpenFilters: () => void;
  openCollections: () => void;
  pickRandom: () => void;
  handleRemoveFilterTag: (tag: ActiveFilterTag) => void;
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
 * 1. LB / RB tabs, with Back, Settings and Refresh. The selected tab is underlined.
 * 2. LT / RT sections of the current tab: collections, deal filters, Discover feeds or calendar views.
 * 3. What the list shows, any active filters, and the tools that change it. Tabs with neither skip it.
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
          id, label: id === "upcoming" ? counted("Upcoming", unreleasedCount) : counted("Recent · Last 30 Days", recentCount),
          active: calendarSubTab === id, select: () => setCalendarSubTab(id),
        }))
      : activeTab === "new_deals"
        ? NEW_DEALS_FILTERS.map(({ mode, label }) => ({
            id: mode, label: counted(label, newDealsCounts?.[mode]),
            active: filter === mode, select: () => chooseNewDealsFilter(mode),
          }))
        : [
            { id: "", label: "All", active: (activeCollection ?? "") === "", select: () => chooseCollection(undefined) },
            ...collections.map(({ id, name }) => ({
              id, label: name, active: activeCollection === id, select: () => chooseCollection(id),
            })),
          ];
  const tools = activeTab === "wishlist" || activeTab === "hot_deals";
  const shownTags = currentActiveTags.length > MAX_TAGS ? currentActiveTags.slice(0, MAX_TAGS - 1) : currentActiveTags;
  const hiddenTags = currentActiveTags.length - shownTags.length;
  return (
    <>
      <Focusable
        className="dwb-tab-bar"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      >
        <DialogButton className="dwb-icon-button" aria-label="Back" onOKActionDescription="Back" onClick={onBack}>
          <FaArrowLeft aria-hidden="true" />
        </DialogButton>
        <div className="dwb-tab-group dwb-main-tabs">
          <ButtonHint button="LB" className="dwb-bumper" label="Previous tab" />
          {tabs.map(id => {
            const { label } = MAIN_TABS.find(tab => tab.id === id)!;
            const active = activeTab === id;
            return (
              <Focusable key={id}
                className={`dwb-chip ${active ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={() => setActiveTab(id)}
                onClick={() => setActiveTab(id)}
              >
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
              <FaCog aria-hidden="true" /> Settings <ButtonHint button="Y" className={FACE_HINT} />
            </span>
          </DialogButton>
          <DialogButton className="dwb-icon-button" onClick={onRefresh} disabled={refreshDisabled}
            aria-label="Refresh" onOKActionDescription="Refresh">
            {refreshing ? <Spinner style={{ width: 14, height: 14 }} /> : <FaSync aria-hidden="true" />}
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

      {(tools || summary) && <Focusable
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
            {shownTags.map((tag) => (
              <Focusable key={tag.key + ":" + (tag.value ?? "")} focusClassName="dwb-focused"
                className={"dwb-active-tag" + (tag.excluded ? " is-excluded" : "")}
                aria-label={"Remove filter " + tag.label}
                onActivate={() => handleRemoveFilterTag(tag)} onClick={() => handleRemoveFilterTag(tag)}>
                <span>{tag.label}</span>
                <FaTimes size={9} aria-hidden="true" />
              </Focusable>
            ))}
            {hiddenTags > 0 && (
              <Focusable className="dwb-active-tag dwb-active-tag-clear" focusClassName="dwb-focused"
                aria-label={hiddenTags + " more filters. Open Filters"} onActivate={handleOpenFilters} onClick={handleOpenFilters}>
                +{hiddenTags} more
              </Focusable>
            )}
            <Focusable className="dwb-active-tag dwb-active-tag-clear" focusClassName="dwb-focused"
              onActivate={reset} onClick={reset}>
              Clear All
            </Focusable>
          </>}
        </div>

        {tools && (
          <div className="dwb-tab-group dwb-tools">
            <Focusable
              className="dwb-chip"
              focusClassName="dwb-focused"
              onActivate={handleOpenSearch}
              onClick={handleOpenSearch}
            >
              <ButtonHint button="L3" className={STICK_HINT} pointer={<FaSearch aria-hidden="true" />} />
              <span>Search</span>
            </Focusable>

            <Focusable
              className="dwb-chip"
              focusClassName="dwb-focused"
              onActivate={handleOpenFilters}
              onClick={handleOpenFilters}
            >
              <ButtonHint button="R3" className={STICK_HINT} pointer={<FaFilter aria-hidden="true" />} />
              <span>Filters</span>
              {currentModalFilterCount > 0 && (
                <span className="dwb-filter-badge">{currentModalFilterCount}</span>
              )}
            </Focusable>

            <Focusable className="dwb-chip" focusClassName="dwb-focused"
              onActivate={() => openCollections()} onClick={() => openCollections()}>
              <ButtonHint button="X" className={FACE_HINT} pointer={<FaFolder aria-hidden="true" />} />
              <span>{activeTab === "wishlist" ? "Collections" : "Presets"}</span>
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
            <Focusable className="dwb-chip" focusClassName="dwb-focused"
              aria-label="Pick a random game" title="Pick a random game"
              onActivate={pickRandom} onClick={pickRandom} onOKActionDescription="Pick a random game">
              <FaDice className="dwb-dice" aria-hidden="true" />
            </Focusable>
          </div>
        )}
      </Focusable>}
    </>
  );
}
