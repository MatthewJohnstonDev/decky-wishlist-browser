import React, { useMemo, useState } from "react";
import {
  DialogBody,
  DialogButton,
  DialogButtonPrimary,
  DialogFooter,
  Focusable,
  ModalRoot,
  NavEntryPositionPreferences,
} from "@decky/ui";
import { FaCheck, FaClock, FaFilter, FaTag, FaUndo, FaUsers } from "react-icons/fa";
import type {
  FamilyLibraryFilter,
  LengthFilter,
  WishlistFilters,
  WishlistGame,
} from "./types";
import {
  countActiveModalFilters,
  filterAndSortWishlist,
  filterHotDeals,
  formatShortPriceLimit,
} from "./utils";

const PRICE_OPTIONS = [0, 5, 10, 15, 20, 30, 50];
const MC_OPTIONS = [0, 70, 80, 85, 90];
const REVIEW_OPTIONS = [0, 70, 80, 90, 95];
const LENGTH_OPTIONS: { value: LengthFilter; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "short", label: "< 10h" },
  { value: "medium", label: "10–25h" },
  { value: "long", label: "25h+" },
];
const FAMILY_OPTIONS: { value: FamilyLibraryFilter; label: string }[] = [
  { value: "all", label: "All Games" },
  { value: "hide_family", label: "Hide In Family" },
  { value: "only_family", label: "In Family Only" },
];

const FILTERS_MODAL_CSS = `
.dwb-filters-modal {
  width: min(680px, calc(100vw - 80px)) !important;
  max-width: min(680px, calc(100vw - 80px)) !important;
  max-height: calc(100vh - 64px) !important;
  padding: 16px 20px !important;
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
  flex: 1 1 auto !important;
  padding: 0 !important;
  margin: 0 !important;
  overflow-y: auto !important;
  max-height: calc(100vh - 196px);
  box-sizing: border-box !important;
}
.dwb-filters-footer {
  flex-shrink: 0 !important;
  margin-top: 14px !important;
  padding-top: 12px !important;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.dwb-filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 6px;
  font-size: 12.5px;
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
  min-width: 104px !important;
  padding: 8px 16px !important;
  margin: 0 !important;
  font-size: 13px !important;
  white-space: nowrap !important;
}
`;

export interface FiltersModalProps {
  mode: "wishlist" | "hot_deals";
  initialFilters: WishlistFilters;
  country: string;
  itadConfigured?: boolean;
  showFamilyOption?: boolean;
  initialIncludeFamilyGames?: boolean;
  /** Used to show a live matching game count in the footer. */
  gamesForCount?: WishlistGame[];
  nowEpochSec?: number;
  onApply: (nextFilters: WishlistFilters, nextIncludeFamilyGames?: boolean) => void;
  closeModal?: () => void;
}

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    style={{
      fontSize: "11px",
      fontWeight: 700,
      textTransform: "uppercase",
      letterSpacing: "0.7px",
      color: "#8f98a0",
      marginBottom: "6px",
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
  showFamilyOption = false,
  initialIncludeFamilyGames = false,
  gamesForCount,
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
    if (!gamesForCount || willReloadForFamily) {
      return null;
    }
    if (mode === "wishlist") {
      return filterAndSortWishlist(gamesForCount, draft, "priority", nowEpochSec).length;
    }
    const base =
      initialIncludeFamilyGames && !draftIncludeFamily
        ? gamesForCount.filter((g) => (g.familyCopies ?? 0) === 0)
        : gamesForCount;
    return filterHotDeals(base, draft).length;
  }, [
    gamesForCount,
    willReloadForFamily,
    mode,
    draft,
    nowEpochSec,
    initialIncludeFamilyGames,
    draftIncludeFamily,
  ]);

  const handleReset = () => {
    setDraft((prev) => ({
      onSaleOnly: false,
      historicalLowOnly: false,
      deckVerifiedOnly: false,
      maxPrice: 0,
      minMetacritic: 0,
      minReviewPercent: 0,
      lengthFilter: "any",
      familyFilter: "all",
      searchQuery: prev.searchQuery,
    }));
    setDraftIncludeFamily(false);
  };

  const handleApply = () => {
    onApply(draft, mode === "hot_deals" ? draftIncludeFamily : undefined);
    closeModal?.();
  };

  const activeFamilyFilter: FamilyLibraryFilter = draft.familyFilter ?? "all";
  const showWishlistFamilyRow =
    mode === "wishlist" && (showFamilyOption || activeFamilyFilter !== "all");
  const showDiscoverFamilyToggle =
    mode === "hot_deals" && (showFamilyOption || draftIncludeFamily);
  const showHistoricalLowToggle =
    mode === "hot_deals" || itadConfigured || draft.historicalLowOnly;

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
            marginBottom: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
            <FaFilter color="#66c0f4" size={15} />
            <span style={{ fontSize: "19px", fontWeight: 800, color: "#ffffff" }}>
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
            style={{ display: "flex", flexDirection: "column", gap: "13px" }}
          >
            {/* Quick Toggles */}
            <div>
              <SectionLabel>Quick Filters</SectionLabel>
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

                {showHistoricalLowToggle && (
                  <Focusable
                    className={`dwb-filter-pill ${
                      draft.historicalLowOnly ? "dwb-filter-pill-active" : ""
                    }`}
                    focusClassName="dwb-focused"
                    onActivate={() =>
                      setDraft((p) => ({ ...p, historicalLowOnly: !p.historicalLowOnly }))
                    }
                    onClick={() =>
                      setDraft((p) => ({ ...p, historicalLowOnly: !p.historicalLowOnly }))
                    }
                  >
                    {draft.historicalLowOnly && <FaCheck size={10} />} ★ Historical Low
                  </Focusable>
                )}

                <Focusable
                  className={`dwb-filter-pill ${
                    draft.deckVerifiedOnly ? "dwb-filter-pill-active" : ""
                  }`}
                  focusClassName="dwb-focused"
                  onActivate={() =>
                    setDraft((p) => ({ ...p, deckVerifiedOnly: !p.deckVerifiedOnly }))
                  }
                  onClick={() =>
                    setDraft((p) => ({ ...p, deckVerifiedOnly: !p.deckVerifiedOnly }))
                  }
                >
                  {draft.deckVerifiedOnly && <FaCheck size={10} />} Deck Verified / Playable
                </Focusable>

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
                      onActivate={() => setDraft((p) => ({ ...p, maxPrice: price }))}
                      onClick={() => setDraft((p) => ({ ...p, maxPrice: price }))}
                    >
                      {formatShortPriceLimit(price, country)}
                    </Focusable>
                  );
                })}
              </Focusable>
            </div>

            {/* Min Metacritic */}
            <div>
              <SectionLabel>Minimum Metacritic Score</SectionLabel>
              <Focusable
                flow-children="row"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", flexWrap: "wrap", gap: "7px" }}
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

            {/* Min Steam Reviews */}
            <div>
              <SectionLabel>Minimum Steam Reviews</SectionLabel>
              <Focusable
                flow-children="row"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", flexWrap: "wrap", gap: "7px" }}
              >
                {REVIEW_OPTIONS.map((pct) => {
                  const selected = draft.minReviewPercent === pct;
                  return (
                    <Focusable
                      key={pct}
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

            {/* Game Length */}
            <div>
              <SectionLabel>
                <FaClock size={10} /> Game Length (HLTB)
              </SectionLabel>
              <Focusable
                flow-children="row"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", flexWrap: "wrap", gap: "7px" }}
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

            {/* Steam Family (Wishlist only) */}
            {showWishlistFamilyRow && (
              <div>
                <SectionLabel>
                  <FaUsers size={10} /> Steam Family Library
                </SectionLabel>
                <Focusable
                  flow-children="row"
                  navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                  style={{ display: "flex", flexWrap: "wrap", gap: "7px" }}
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
