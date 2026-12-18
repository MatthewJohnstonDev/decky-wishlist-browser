import React, { useMemo, useState } from "react";
import {
  DialogBody,
  DialogButton,
  DialogButtonPrimary,
  DialogFooter,
  Focusable,
  TextField,
  ModalRoot,
  NavEntryPositionPreferences,
} from "@decky/ui";
import { FaCalendarAlt, FaCheck, FaClock, FaFilter, FaTag, FaUndo, FaUsers } from "react-icons/fa";
import { FEATURES } from "./filtering";
import { createResetFilters } from "./uiStateCache";
import { DeckCompatIcon } from "./DeckCompatIcon";
import type {
  FamilyLibraryFilter,
  LengthFilter,
  ReleaseDateFilter,
  WishlistFilters,
  WishlistGame,
} from "./types";
import {
  countActiveModalFilters,
  countMatchingHotDeals,
  countMatchingWishlist,
  formatShortPriceLimit,
  REVIEW_COUNTS,
} from "./utils";

const genres = new Set(["Action", "Adventure", "Casual", "Indie", "Massively Multiplayer", "Racing", "RPG",
  "Simulation", "Sports", "Strategy", "Puzzle", "Platformer", "Shooter", "Horror", "Survival", "Fighting"]);
const PRICE_OPTIONS = [0, 5, 10, 15, 20, 30, 50];
const MC_OPTIONS = [0, 70, 80, 85, 90];
const REVIEW_OPTIONS = [0, 70, 80, 85, 90, 95];
const LENGTH_OPTIONS: { value: LengthFilter; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "short", label: "< 10h" },
  { value: "medium", label: "10–25h" },
  { value: "long", label: "25h+" },
];
const RELEASE_DATE_OPTIONS: { value: ReleaseDateFilter; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "30d", label: "Last 30 Days" },
  { value: "90d", label: "Last 90 Days" },
  { value: "1y", label: "Last Year" },
  { value: "older", label: "1+ Year Old" },
];
const FAMILY_OPTIONS: { value: FamilyLibraryFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "hide_family", label: "Hide Family" },
  { value: "only_family", label: "In Family" },
];

const FILTERS_MODAL_CSS = `
.dwb-filters-modal {
  width: min(680px, calc(100vw - 80px)) !important;
  max-width: min(680px, calc(100vw - 80px)) !important;
  max-height: calc(100vh - 36px) !important;
  padding: 12px 18px !important;
  overflow-y: auto !important;
  box-sizing: border-box !important;
}
.dwb-filters-modal [class*="DialogContent_InnerWidth"] {
  max-width: 100% !important;
  width: 100% !important;
  box-sizing: border-box !important;
}
.dwb-filters-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  box-sizing: border-box;
}
.dwb-filters-body {
  flex: 0 0 auto !important;
  padding: 0 !important;
  margin: 0 !important;
  overflow: visible !important;
  box-sizing: border-box !important;
}
.dwb-filters-footer {
  flex-shrink: 0 !important;
  margin-top: 10px !important;
  padding-top: 10px !important;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.dwb-filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.07);
  color: #c6d4df;
  border: 2px solid transparent;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.dwb-filter-pill.dwb-filter-pill-active {
  background: rgba(102, 192, 244, 0.24);
  color: #ffffff;
  border-color: rgba(102, 192, 244, 0.72);
}
.dwb-filter-pill.dwb-focused,
.dwb-filter-pill.gpfocus {
  border-color: #ffffff !important;
  box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.55);
  outline: none;
}
.dwb-filters-footer-actions button {
  width: auto !important;
  min-width: 100px !important;
  padding: 7px 14px !important;
  margin: 0 !important;
  font-size: 12.5px !important;
  white-space: nowrap !important;
}
`;

export interface FiltersModalProps {
  mode: "wishlist" | "hot_deals";
  initialFilters: WishlistFilters;
  country: string;
  itadConfigured?: boolean;
  showHeroic?: boolean;
  showFamilyOption?: boolean;
  initialIncludeFamilyGames?: boolean;
  /** Used to show a live matching game count in the footer. */
  gamesForCount?: WishlistGame[];
  /** Feed-aware counter for Discover feeds with extra eligibility rules (e.g. For You, Ending Soon). */
  countGames?: (draft: WishlistFilters, includeFamilyGames: boolean) => number;
  nowEpochSec?: number;
  onApply: (nextFilters: WishlistFilters, nextIncludeFamilyGames?: boolean) => void;
  closeModal?: () => void;
}

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    style={{
      fontSize: "10.5px",
      fontWeight: 700,
      textTransform: "uppercase",
      letterSpacing: "0.7px",
      color: "#8f98a0",
      marginBottom: "4px",
      display: "flex",
      alignItems: "center",
      gap: "6px",
    }}
  >
    {children}
  </div>
);

export const FiltersModal: React.FC<FiltersModalProps> = ({
  mode,
  initialFilters,
  country,
  itadConfigured = true,
  showHeroic = false,
  showFamilyOption = false,
  initialIncludeFamilyGames = false,
  gamesForCount,
  countGames,
  nowEpochSec,
  onApply,
  closeModal,
}) => {
  const [draft, setDraft] = useState<WishlistFilters>(() => ({ ...initialFilters }));
  const [draftIncludeFamily, setDraftIncludeFamily] = useState<boolean>(
    () => initialIncludeFamilyGames
  );

  const activeCount = useMemo(
    () =>
      countActiveModalFilters(draft, {
        mode,
        includeFamilyGames: draftIncludeFamily,
      }),
    [draft, mode, draftIncludeFamily]
  );

  const willReloadForFamily =
    mode === "hot_deals" && !initialIncludeFamilyGames && draftIncludeFamily;

  const liveMatchCount = useMemo(() => {
    if (willReloadForFamily) {
      return null;
    }
    if (mode === "hot_deals" && countGames) {
      return countGames(draft, draftIncludeFamily);
    }
    if (!gamesForCount) {
      return null;
    }
    if (mode === "wishlist") {
      return countMatchingWishlist(gamesForCount, draft, nowEpochSec);
    }
    const base =
      initialIncludeFamilyGames && !draftIncludeFamily
        ? gamesForCount.filter((g) => (g.familyCopies ?? 0) === 0)
        : gamesForCount;
    return countMatchingHotDeals(base, draft, nowEpochSec);
  }, [
    gamesForCount,
    countGames,
    willReloadForFamily,
    mode,
    draft,
    nowEpochSec,
    initialIncludeFamilyGames,
    draftIncludeFamily,
  ]);

  const [inputs, values] = useState<Partial<Record<"minPrice" | "maxPrice" | "minDiscount", string>>>({});
  const [expanded, expand] = useState(false);
  const [tagQuery, searchTags] = useState("");
  const [limit, setLimit] = useState(24);
  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const game of gamesForCount ?? []) for (const tag of new Set(game.tags))
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [gamesForCount]);
  const matching = tags.filter(([t]) => !genres.has(t) && t.toLowerCase().includes(tagQuery.toLowerCase()));
  const chip = (text: string, active: boolean, action: () => void, key = text) =>
    <Focusable key={key} className={"dwb-filter-pill" + (active ? " dwb-filter-pill-active" : "")}
      focusClassName="dwb-focused" onClick={action} onActivate={action}>{text}</Focusable>;
  function tagChip([tag, n]: [string, number]) {
    const inc = draft.includeTags?.includes(tag);
    const exc = draft.excludeTags?.includes(tag);
    return chip((inc ? "＋ " : exc ? "− " : "") + tag + " (" + n + ")", !!(inc || exc), () => {
      const includeTags = (draft.includeTags ?? []).filter(x => x !== tag);
      const excludeTags = (draft.excludeTags ?? []).filter(x => x !== tag);
      if (inc) excludeTags.push(tag);
      else if (!exc) includeTags.push(tag);
      setDraft({ ...draft, includeTags, excludeTags });
    }, tag);
  }
  const wrap = { display: "flex", gap: 6, flexWrap: "wrap" } as const;
  const handleReset = () => {
    setDraft((prev) => ({
      ...createResetFilters(),
      searchQuery: prev.searchQuery,
      collectionId: prev.collectionId,
    }));
    setDraftIncludeFamily(false);
    values({});
  };

  const handleApply = () => {
    onApply(draft, mode === "hot_deals" ? draftIncludeFamily : undefined);
    closeModal?.();
  };

  const activeFamilyFilter: FamilyLibraryFilter = draft.familyFilter ?? "all";
  const activeReleaseFilter: ReleaseDateFilter = draft.releaseDateFilter ?? "any";
  const showWishlistFamilyRow =
    mode === "wishlist" && (showFamilyOption || activeFamilyFilter !== "all");
  const showDiscoverFamilyToggle =
    mode === "hot_deals" && (showFamilyOption || draftIncludeFamily);
  const showHistoricalLowToggle =
    itadConfigured || draft.historicalLowOnly || draft.nearLowOnly;
  const toggle = (key: "freeOnly" | "noDlc" | "noEarlyAccess" | "hasDemo" | "endingSoon" | "historicalLowOnly" | "nearLowOnly" | "deckVerifiedOnly" | "deckPlayableOnly" | "fullControllerOnly",
                  label: string, icon?: React.ReactNode) => {
    const flip = () => setDraft(p => ({ ...p, [key]: !p[key] }));
    return (
      <Focusable className={`dwb-filter-pill ${draft[key] ? "dwb-filter-pill-active" : ""}`}
        focusClassName="dwb-focused" onActivate={flip} onClick={flip}>
        {draft[key] ? <FaCheck size={10} /> : icon} {label}
      </Focusable>
    );
  };

  const applyLabel =
    liveMatchCount !== null
      ? `Show ${liveMatchCount} ${liveMatchCount === 1 ? "Game" : "Games"}`
      : "Apply Filters";

  return (
    <ModalRoot
      className="dwb-filters-modal"
      closeModal={closeModal}
      onCancel={closeModal}
    >
      <style>{FILTERS_MODAL_CSS}</style>
      <div className="dwb-filters-shell">
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            marginBottom: "10px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <FaFilter color="#66c0f4" size={14} />
            <span style={{ fontSize: "17px", fontWeight: 800, color: "#ffffff" }}>
              {mode === "wishlist" ? "Wishlist Filters" : "Discover Filters"}
            </span>
            {activeCount > 0 && (
              <span
                style={{
                  fontSize: "11.5px",
                  fontWeight: 700,
                  color: "#ffffff",
                  backgroundColor: "rgba(102, 192, 244, 0.25)",
                  border: "1px solid rgba(102, 192, 244, 0.55)",
                  borderRadius: "999px",
                  padding: "2px 9px",
                }}
              >
                {activeCount} active
              </span>
            )}
          </div>

          {draft.searchQuery.trim() && (
            <span
              style={{
                fontSize: "11.5px",
                color: "#9eb4c8",
                maxWidth: "220px",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              Search: &ldquo;{draft.searchQuery.trim()}&rdquo;
            </span>
          )}
        </div>

        <DialogBody className="dwb-filters-body">
          <Focusable
            flow-children="column"
            navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
            style={{ display: "flex", flexDirection: "column", gap: "9px" }}
          >
            <Focusable flow-children="row" style={wrap}>
              {chip("Genres, tags & features " + (expanded ? "▴" : "▾"), expanded, () => expand(!expanded), "expand")}
              {toggle("noDlc", "Hide DLC")}{toggle("noEarlyAccess", "Hide Early Access")}
              {toggle("hasDemo", "Has demo")}{toggle("freeOnly", "Free to play")}
            </Focusable>
            {expanded && <>
              <SectionLabel>Features · require all selected</SectionLabel>
              <Focusable flow-children="row" style={wrap}>
                {Object.entries(FEATURES).map(([k, label]) => {
                  const values = draft.features ?? [];
                  return chip(label, values.includes(+k), () => setDraft({ ...draft, features:
                    values.includes(+k) ? values.filter(x => x !== +k) : [...values, +k] }));
                })}
              </Focusable>
              <SectionLabel>Steam genres & tags · select to include (+), exclude (−), then clear</SectionLabel>
              <Focusable flow-children="row" style={wrap}>
                {chip(draft.matchAll ? "Match all" : "Match any", true, () => setDraft({ ...draft, matchAll: !draft.matchAll }), "matchAll")}
                {tags.filter(([t]) => genres.has(t)).map(tagChip)}
              </Focusable>
              <TextField value={tagQuery} placeholder="Find a tag" onChange={e => { searchTags(e.target.value); setLimit(24); }} />
              <Focusable flow-children="row" style={wrap}>
                {matching.slice(0, limit).map(tagChip)}
                {matching.length > limit && chip("More tags…", false, () => setLimit(limit + 24))}
              </Focusable>
            </>}
            <Focusable flow-children="row" style={{ display: "flex", gap: 12 }}>
              {(["minPrice","maxPrice","minDiscount"] as const).map((key, i) =>
                <div key={key} style={{ flex: 1 }}>
                  <TextField label={["Minimum price","Maximum price","Minimum % off"][i]}
                    value={inputs[key] ?? String(draft[key] || "")} placeholder="Any" onChange={e => {
                      const raw = e.target.value.replace(",", ".");
                      if (!/^\d{0,7}(\.\d{0,2})?$/.test(raw) || key === "minDiscount" && Number(raw) > 100) return;
                      const n = Number(raw) || 0;
                      if (n > 1000000) return;
                      values({ ...inputs, [key]: raw });
                      setDraft({ ...draft, [key]: n });
                    }} />
                </div>)}
            </Focusable>
            {/* Quick Toggles */}
            <div>
              <SectionLabel>Quick filters{showHistoricalLowToggle && " · Select either or both price ratings"}</SectionLabel>
              <Focusable
                flow-children="row"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}
              >
                {mode === "wishlist" && (
                  <Focusable
                    className={`dwb-filter-pill ${
                      draft.onSaleOnly ? "dwb-filter-pill-active" : ""
                    }`}
                    focusClassName="dwb-focused"
                    onActivate={() => setDraft((p) => ({ ...p, onSaleOnly: !p.onSaleOnly }))}
                    onClick={() => setDraft((p) => ({ ...p, onSaleOnly: !p.onSaleOnly }))}
                  >
                    {draft.onSaleOnly ? <FaCheck size={10} /> : <FaTag size={10} />} On Sale Only
                  </Focusable>
                )}

                {toggle("endingSoon", "Ends within 24h")}
                {showHistoricalLowToggle && toggle("historicalLowOnly", "★ All-time low")}
                {showHistoricalLowToggle && toggle("nearLowOnly", "Near low (above low by ≤15%)")}
                {showDiscoverFamilyToggle && (
                  <Focusable
                    className={`dwb-filter-pill ${
                      draftIncludeFamily ? "dwb-filter-pill-active" : ""
                    }`}
                    focusClassName="dwb-focused"
                    onActivate={() => setDraftIncludeFamily((v) => !v)}
                    onClick={() => setDraftIncludeFamily((v) => !v)}
                  >
                    {draftIncludeFamily ? <FaCheck size={10} /> : <FaUsers size={10} />} Show
                    Family Games
                  </Focusable>
                )}
              </Focusable>
            </div>

            <div>
              <SectionLabel>Steam Deck · Select either or both ratings</SectionLabel>
              <Focusable flow-children="row" style={{ display: "flex", gap: 8 }}>
                {toggle("deckVerifiedOnly", "Verified", <DeckCompatIcon category={3} size={13} />)}
                {toggle("deckPlayableOnly", "Playable", <DeckCompatIcon category={2} size={13} />)}
                {toggle("fullControllerOnly", "Full controller support")}
              </Focusable>
            </div>

            {/* Max Price */}
            <div>
              <SectionLabel>Max Price</SectionLabel>
              <Focusable
                flow-children="row"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", flexWrap: "wrap", gap: "7px" }}
              >
                {PRICE_OPTIONS.map((price) => {
                  const selected = draft.maxPrice === price;
                  return (
                    <Focusable
                      key={price}
                      className={`dwb-filter-pill ${selected ? "dwb-filter-pill-active" : ""}`}
                      focusClassName="dwb-focused"
                      onActivate={() => { values({ ...inputs, maxPrice: undefined }); setDraft(p => ({ ...p, maxPrice: price })); }}
                      onClick={() => { values({ ...inputs, maxPrice: undefined }); setDraft(p => ({ ...p, maxPrice: price })); }}
                    >
                      {formatShortPriceLimit(price, country)}
                    </Focusable>
                  );
                })}
              </Focusable>
            </div>

            {mode === "wishlist" && <Focusable flow-children="row" style={wrap}>
              {(["released", "all", "upcoming"] as const).map((scope, i) =>
                chip(["Released", "All releases", "Upcoming only"][i], (draft.releaseScope ?? "released") === scope,
                  () => setDraft({ ...draft, releaseScope: scope })))}
            </Focusable>}
            {/* Release Date */}
            <div>
              <SectionLabel>
                <FaCalendarAlt size={10} /> Release Date
              </SectionLabel>
              <Focusable
                flow-children="row"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}
              >
                {RELEASE_DATE_OPTIONS.map((opt) => {
                  const selected = activeReleaseFilter === opt.value;
                  return (
                    <Focusable
                      key={opt.value}
                      className={`dwb-filter-pill ${selected ? "dwb-filter-pill-active" : ""}`}
                      focusClassName="dwb-focused"
                      onActivate={() => setDraft((p) => ({ ...p, releaseDateFilter: opt.value }))}
                      onClick={() => setDraft((p) => ({ ...p, releaseDateFilter: opt.value }))}
                    >
                      {opt.label}
                    </Focusable>
                  );
                })}
              </Focusable>
            </div>

            {/* Min Metacritic & Min Steam Reviews (2-column compact row) */}
            <Focusable
              flow-children="row"
              navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
              style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}
            >
              <div>
                <SectionLabel>Min Metacritic</SectionLabel>
                <Focusable
                  flow-children="row"
                  navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                  style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}
                >
                  {MC_OPTIONS.map((score) => {
                    const selected = draft.minMetacritic === score;
                    return (
                      <Focusable
                        key={score}
                        className={`dwb-filter-pill ${selected ? "dwb-filter-pill-active" : ""}`}
                        focusClassName="dwb-focused"
                        onActivate={() => setDraft((p) => ({ ...p, minMetacritic: score }))}
                        onClick={() => setDraft((p) => ({ ...p, minMetacritic: score }))}
                      >
                        {score === 0 ? "Any" : `${score}+`}
                      </Focusable>
                    );
                  })}
                </Focusable>
              </div>

              <div>
                <SectionLabel>Min Steam Reviews</SectionLabel>
                <Focusable
                  flow-children="row"
                  navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                  style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}
                >
                  {REVIEW_OPTIONS.map((pct) => {
                    const selected = draft.minReviewPercent === pct;
                    return (
                      <Focusable
                        key={pct}
                        style={{ paddingInline: 6 }}
                        className={`dwb-filter-pill ${selected ? "dwb-filter-pill-active" : ""}`}
                        focusClassName="dwb-focused"
                        onActivate={() => setDraft((p) => ({ ...p, minReviewPercent: pct }))}
                        onClick={() => setDraft((p) => ({ ...p, minReviewPercent: pct }))}
                      >
                        {pct === 0 ? "Any" : `${pct}%+`}
                      </Focusable>
                    );
                  })}
                </Focusable>
              </div>
            </Focusable>

            <div>
              <SectionLabel>Steam review count</SectionLabel>
              <Focusable flow-children="row" style={{ display: "flex", gap: 6 }}>
                {(["any", "under500", "under1000", "100", "1000", "10000"] as const).map(value => {
                  const select = () => setDraft(p => ({ ...p, reviewCountFilter: value }));
                  const active = (draft.reviewCountFilter ?? "any") === value;
                  return (
                    <Focusable key={value} className={`dwb-filter-pill ${active ? "dwb-filter-pill-active" : ""}`}
                      focusClassName="dwb-focused" onActivate={select} onClick={select}>
                      {REVIEW_COUNTS[value]}
                    </Focusable>
                  );
                })}
              </Focusable>
            </div>

            {/* Game Length & Steam Family (2-column compact row when Family is shown) */}
            <Focusable
              flow-children="row"
              navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
              style={
                showWishlistFamilyRow
                  ? { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }
                  : { display: "block" }
              }
            >
              <div>
                <SectionLabel>
                  <FaClock size={10} /> Game Length (HLTB)
                </SectionLabel>
                <Focusable
                  flow-children="row"
                  navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                  style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}
                >
                  {LENGTH_OPTIONS.map((opt) => {
                    const selected = draft.lengthFilter === opt.value;
                    return (
                      <Focusable
                        key={opt.value}
                        className={`dwb-filter-pill ${selected ? "dwb-filter-pill-active" : ""}`}
                        focusClassName="dwb-focused"
                        onActivate={() => setDraft((p) => ({ ...p, lengthFilter: opt.value }))}
                        onClick={() => setDraft((p) => ({ ...p, lengthFilter: opt.value }))}
                      >
                        {opt.label}
                      </Focusable>
                    );
                  })}
                </Focusable>
              </div>

              {showWishlistFamilyRow && (
                <div>
                  <SectionLabel>
                    <FaUsers size={10} /> Steam Family
                  </SectionLabel>
                  <Focusable
                    flow-children="row"
                    navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                    style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}
                  >
                    {FAMILY_OPTIONS.map((opt) => {
                      const selected = activeFamilyFilter === opt.value;
                      return (
                        <Focusable
                          key={opt.value}
                          className={`dwb-filter-pill ${selected ? "dwb-filter-pill-active" : ""}`}
                          focusClassName="dwb-focused"
                          onActivate={() => setDraft((p) => ({ ...p, familyFilter: opt.value }))}
                          onClick={() => setDraft((p) => ({ ...p, familyFilter: opt.value }))}
                        >
                          {opt.label}
                        </Focusable>
                      );
                    })}
                  </Focusable>
                </div>
              )}
            </Focusable>

            {(showHeroic || (draft.externalFilter ?? "all") !== "all") && <div>
              <SectionLabel>Owned elsewhere · Heroic</SectionLabel>
              <Focusable flow-children="row" style={{ display: "flex", gap: 6 }}>
                {(["all", "hide", "only"] as const).map(value => {
                  const select = () => setDraft(prev => ({ ...prev, externalFilter: value }));
                  return <Focusable key={value} focusClassName="dwb-focused"
                    className={"dwb-filter-pill" + ((draft.externalFilter ?? "all") === value ? " dwb-filter-pill-active" : "")}
                    onActivate={select} onClick={select}>
                    {{ all: "All", hide: "Hide owned", only: "Owned only" }[value]}
                  </Focusable>;
                })}
              </Focusable>
            </div>}

            {willReloadForFamily && (
              <div style={{ fontSize: "12px", color: "#9eb4c8" }}>
                Applying will reload Discover to include games from your Steam Family library.
              </div>
            )}
          </Focusable>
        </DialogBody>

        <DialogFooter className="dwb-filters-footer">
          <Focusable
            className="dwb-filters-footer-actions"
            flow-children="row"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "10px",
              width: "100%",
            }}
          >
            <DialogButton
              onClick={handleReset}
              disabled={activeCount === 0}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "6px",
              }}
            >
              <FaUndo size={11} /> Reset All
            </DialogButton>

            <Focusable
              flow-children="row"
              style={{ display: "flex", alignItems: "center", gap: "10px" }}
            >
              <DialogButton onClick={() => closeModal?.()}>Cancel</DialogButton>
              <DialogButtonPrimary onClick={handleApply}>{applyLabel}</DialogButtonPrimary>
            </Focusable>
          </Focusable>
        </DialogFooter>
      </div>
    </ModalRoot>
  );
};
