import { updateSession } from "./browserSession";
import React from "react";
import { Dropdown, Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { FaCalendarAlt, FaDice, FaFolder, FaFilter, FaFire, FaHeart, FaSearch, FaTimes } from "react-icons/fa";
import { DISCOVER_FEEDS, DISCOVER_ORDERS, type HotDealsSummary } from "./HotDealsTab";
import type { BrowserTab, CalendarSubTab, DiscoverOrder, HotDealsSortMode, SortMode, WishlistSubTab } from "./types";
import { uiStateCache } from "./uiStateCache";
import type { ActiveFilterKey } from "./utils";

export const SORT_OPTIONS: { data: SortMode; label: string }[] = [
  { data: "discount", label: "Sort: Discount" },
  { data: "savings", label: "Sort: Savings" },
  { data: "priority", label: "Sort: Priority" },
  { data: "price_asc", label: "Sort: Price (Low → High)" },
  { data: "best_buys", label: "Sort: Best Buys" },
  { data: "ending_soon", label: "Sort: Ending Soon" },
  { data: "deal_score", label: "Sort: Best vs Low" },
  { data: "reviews", label: "Sort: Highest Rated" },
  { data: "metacritic", label: "Sort: Metacritic" },
  { data: "hltb_asc", label: "Sort: Shortest (HLTB)" },
  { data: "release_date", label: "Sort: Newest Releases" },
  { data: "release_date_asc", label: "Sort: Oldest Releases" },
  { data: "date_added", label: "Sort: Date Added" },
];

interface Props {
  unseen: number;
  readOnly?: boolean;
  wishlistSubTab: WishlistSubTab;
  chooseNewDeals: () => void;
  waitlist: () => void;
  activeTab: BrowserTab;
  setActiveTab: (tab: BrowserTab) => void;
  collections: { id: string; name: string }[];
  activeCollection?: string;
  chooseCollection: (id?: string) => void;
  calendarSubTab: CalendarSubTab;
  setCalendarSubTab: (tab: CalendarSubTab) => void;
  releasedCount: number;
  recentCount: number;
  unreleasedCount: number;
  filteredCount: number;
  scopedCount: number;
  hotDealsSummary: HotDealsSummary;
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

export function BrowserToolbar({
  unseen, readOnly, wishlistSubTab, chooseNewDeals, waitlist, activeTab, setActiveTab, collections, activeCollection, chooseCollection, calendarSubTab, setCalendarSubTab, releasedCount, recentCount, unreleasedCount,
  filteredCount, scopedCount, hotDealsSummary, currentSearchQuery, currentModalFilterCount,
  currentHasAnyFilters, currentActiveTags, handleOpenSearch, handleOpenFilters, openCollections,
  pickRandom, handleRemoveFilterTag, reset, clearSearch, sortMode, setSortMode, order, setOrder, hotDealsSort, setHotDealsSort,
}: Props) {
  const isNewDeals = activeTab === "wishlist" && !readOnly && wishlistSubTab === "new_deals";
  const subtabs = activeTab === "hot_deals"
    ? DISCOVER_FEEDS.map(({ data, label }) => ({ id: data, label, active: hotDealsSort === data, select: () => setHotDealsSort(data) }))
    : activeTab === "calendar"
      ? (["upcoming", "recent"] as const).map(id => ({
          id, label: id === "upcoming" ? "Upcoming (" + unreleasedCount + ")" : "Recent · Last 30 Days (" + recentCount + ")",
          active: calendarSubTab === id, select: () => setCalendarSubTab(id),
        }))
      : [
          { id: "", label: "All", active: !isNewDeals && (activeCollection ?? "") === "", select: () => chooseCollection(undefined) },
          ...(!readOnly ? [{
            id: "__new_deals__",
            label: "New Deals" + (unseen ? " (" + unseen + ")" : ""),
            active: isNewDeals,
            select: chooseNewDeals,
          }] : []),
          ...collections.map(({ id, name }) => ({
            id, label: name, active: !isNewDeals && activeCollection === id, select: () => chooseCollection(id),
          })),
        ];
  return (
    <>
      {/* Merged Navigation Tabs + Compact Controls */}
      <Focusable
        className="dwb-tab-bar"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        style={{
          marginBottom:
            activeTab === "calendar"
              ? "10px"
              : currentHasAnyFilters
                ? "10px"
                : "14px",
        }}
      >
        <div className="dwb-tab-group">
          <span className="dwb-bumper" aria-label="Previous tab">LB</span>
          <Focusable
            className={`dwb-chip ${activeTab === "wishlist" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setActiveTab("wishlist")}
            onClick={() => setActiveTab("wishlist")}
          >
            <FaHeart size={11} /> Wishlist ({releasedCount})
          </Focusable>

          <Focusable
            className={`dwb-chip ${activeTab === "hot_deals" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setActiveTab("hot_deals")}
            onClick={() => setActiveTab("hot_deals")}
          >
            <FaFire size={11} color={activeTab === "hot_deals" ? "#ff9f43" : undefined} />{" "}
            Discover
          </Focusable>

          <Focusable
            className={`dwb-chip ${activeTab === "calendar" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setActiveTab("calendar")}
            onClick={() => setActiveTab("calendar")}
          >
            <FaCalendarAlt size={11} /> Calendar
          </Focusable>
          <span className="dwb-bumper" aria-label="Next tab">RB</span>
        </div>

        {(activeTab === "wishlist" && !isNewDeals || activeTab === "hot_deals" && hotDealsSort !== "bundles") && (
          <div className="dwb-tab-group">
            <Focusable
              className={`dwb-chip ${currentSearchQuery ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={handleOpenSearch}
              onClick={handleOpenSearch}
              style={{ maxWidth: "120px" }}
            >
              <FaSearch size={11} style={{ flexShrink: 0 }} />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {currentSearchQuery ? `"${currentSearchQuery}"` : "Search"}
              </span>
              <span className="dwb-bumper dwb-bumper-hint" aria-label="Left stick click">L3</span>
            </Focusable>

            <Focusable
              className={`dwb-chip ${currentModalFilterCount > 0 ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={handleOpenFilters}
              onClick={handleOpenFilters}
            >
              <FaFilter size={11} />
              <span>Filters</span>
              <span className="dwb-bumper dwb-bumper-hint" aria-label="Right stick click">R3</span>
              {currentModalFilterCount > 0 && (
                <span className="dwb-filter-badge">{currentModalFilterCount}</span>
              )}
            </Focusable>

            <Focusable className="dwb-chip" focusClassName="dwb-focused"
              onActivate={() => openCollections()} onClick={() => openCollections()}>
              <FaFolder size={12} /> {activeTab === "wishlist" ? "Collections" : "Presets"} <span className="dwb-bumper dwb-bumper-hint" aria-label="X button">X</span>
            </Focusable>
            <Focusable className="dwb-chip" focusClassName="dwb-focused"
              onActivate={pickRandom} onClick={pickRandom} onOKActionDescription="Pick a random game">
              <FaDice size={14} /> Random
            </Focusable>

            {activeTab === "wishlist" && <Focusable className="dwb-chip" focusClassName="dwb-focused"
              onActivate={waitlist} onClick={waitlist}>ITAD Waitlist</Focusable>}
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
          </div>
        )}
      </Focusable>

      {subtabs.length > 1 && (
        <Focusable className="dwb-subtab-bar dwb-feed-bar" flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}>
          <span className="dwb-bumper" aria-label="Previous section">LT</span>
          <div className="dwb-subtab-items">
            {subtabs.map(({ id, label, active, select }) =>
              <Focusable key={id} className={"dwb-chip" + (active ? " dwb-chip-active" : "")}
                focusClassName="dwb-focused" onActivate={select} onClick={select}
                onGamepadFocus={e => (e.currentTarget as HTMLElement | null)?.scrollIntoView({ block: "nearest", inline: "nearest" })}>
                {label}
              </Focusable>)}
          </div>
          <span className="dwb-bumper" aria-label="Next section">RT</span>
        </Focusable>
      )}

      {/* Slim Active Filters Strip (only visible when at least one filter or search is active) */}
      {(activeTab === "wishlist" && !isNewDeals || activeTab === "hot_deals" && hotDealsSort !== "bundles") && currentHasAnyFilters && (
        <Focusable
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "8px",
            backgroundColor: "rgba(0, 0, 0, 0.24)",
            border: "1px solid rgba(102, 192, 244, 0.2)",
            borderRadius: "8px",
            padding: "6px 10px",
            marginBottom: "14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
            <span style={{ fontSize: "11px", fontWeight: 700, color: "#8f98a0", marginRight: "2px" }}>
              Active:
            </span>

            {currentSearchQuery && (
              <Focusable
                className="dwb-active-tag"
                focusClassName="dwb-focused"
                onActivate={clearSearch} onClick={clearSearch}
              >
                <span>&ldquo;{currentSearchQuery}&rdquo;</span>
                <FaTimes size={9} />
              </Focusable>
            )}

            {currentActiveTags.map((tag) => (
              <Focusable
                key={tag.key}
                className="dwb-active-tag"
                focusClassName="dwb-focused"
                onActivate={() => handleRemoveFilterTag(tag.key)}
                onClick={() => handleRemoveFilterTag(tag.key)}
              >
                <span>{tag.label}</span>
                <FaTimes size={9} />
              </Focusable>
            ))}

            <Focusable
              className="dwb-active-tag dwb-active-tag-clear"
              focusClassName="dwb-focused"
              onActivate={reset}
              onClick={reset}
            >
              Clear All
            </Focusable>
          </div>

          {activeTab === "hot_deals" ? (
            !hotDealsSummary.loading &&
            !hotDealsSummary.needsItadKey && (
              <span style={{ fontSize: "11.5px", color: "#9eb4c8", whiteSpace: "nowrap" }}>
                Showing {hotDealsSummary.visibleCount} of {hotDealsSummary.loadedCount}
              </span>
            )
          ) : (
            releasedCount > 0 && (
              <span style={{ fontSize: "11.5px", color: "#9eb4c8", whiteSpace: "nowrap" }}>
                Showing {filteredCount} of {scopedCount}
              </span>
            )
          )}
        </Focusable>
      )}
    </>
  );
}
