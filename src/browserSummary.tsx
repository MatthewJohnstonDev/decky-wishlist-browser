import React from "react";
import type { WishlistFilters } from "./types";
import type { DiscoverControls } from "./useDiscoverControls";
import type { useWishlistLists } from "./useWishlistLists";

export const READ_ONLY_NOTE = "Another account · Read only";

/** What Discover's list bar says about the loaded feed. */
export function discoverSummary({ summary, chart, sort }: DiscoverControls, country: string) {
  if (summary.loading || summary.needsItadKey) return null;
  return (
    <>
      {summary.visibleCount === summary.loadedCount
        ? `${summary.visibleCount} games`
        : `${summary.visibleCount} matches from ${summary.loadedCount} eligible games`}
      {chart && (sort === "trending" ? " · Biggest weekly rank gains" : " · Most players online now")}
      {` · ${chart ? "Steam " : ""}${country}`}
      {summary.checkingPlaytimes ? " · Checking playtimes" : ""}
      {summary.checkingRatings
        ? ` · Scanning MC ${summary.mcLoadedCount}/${summary.loadedCount}`
        : ""}
    </>
  );
}

interface WishlistSummaryOptions extends Pick<ReturnType<typeof useWishlistLists>,
  "listSummary" | "scopedGames" | "unreleasedCount"> {
  releaseScope: WishlistFilters["releaseScope"];
  inCollection: boolean;
  hasActiveFilters: boolean;
  itadConfigured: boolean;
  country: string;
  readOnly: boolean;
  scanStatus: string;
}

/** What Wishlist's list bar says about the current collection and filters. */
export function wishlistSummary({
  listSummary, scopedGames, unreleasedCount, releaseScope, inCollection, hasActiveFilters, itadConfigured,
  country, readOnly, scanStatus,
}: WishlistSummaryOptions) {
  return (
    <>
      {listSummary.total !== scopedGames.length && <b>{listSummary.total} of </b>}
      <b>{scopedGames.length} {releaseScope === "all" ? "games" : releaseScope === "upcoming" ? "upcoming" : "released"}</b>
      {!inCollection && !hasActiveFilters && unreleasedCount > 0 && ` · ${unreleasedCount} upcoming`}
      {/* The active filters take this space, and already say what the list is limited to. */}
      {!hasActiveFilters && <>
        {" · "}{listSummary.onSaleCount} on sale
        {itadConfigured && <> · <span className="dwb-summary-low">{listSummary.historicalLowCount} at all-time low</span></>}
        {listSummary.inFamilyCount > 0 ? ` · ${listSummary.inFamilyCount} in family` : ""}
      </>}
      {` · ${country}`}{readOnly ? ` · ${READ_ONLY_NOTE}` : ""}
      {scanStatus && <span className="dwb-scan-status">{scanStatus}</span>}
    </>
  );
}
