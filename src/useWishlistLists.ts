import { useMemo } from "react";
import { collectionGames, type Collection } from "./collections";
import type { BrowserTab, CalendarSubTab, SortMode, WishlistFilters, WishlistGame } from "./types";
import {
  filterAndSortWishlist,
  getRecentWishlistReleases,
  groupWishlistCalendar,
  isUnreleasedGame,
  summarizeWishlist,
} from "./utils";

interface Options {
  games: WishlistGame[];
  activeTab: BrowserTab;
  calendarSubTab: CalendarSubTab;
  filters: WishlistFilters;
  sortMode: SortMode;
  group?: Collection;
  nowEpochSec: number;
}

/** The game lists behind Wishlist and Calendar. Only the open tab's lists are worked out. */
export function useWishlistLists({ games, activeTab, calendarSubTab, filters, sortMode, group, nowEpochSec }: Options) {
  const releasedCount = useMemo(
    () => games.filter((g) => !isUnreleasedGame(g, nowEpochSec)).length,
    [games, nowEpochSec]
  );

  const recentGames = useMemo(
    () => (activeTab === "calendar" ? getRecentWishlistReleases(games, nowEpochSec, 30) : []),
    [activeTab, games, nowEpochSec]
  );

  const calendarSections = useMemo(
    () =>
      activeTab === "calendar" && calendarSubTab === "upcoming"
        ? groupWishlistCalendar(games, nowEpochSec)
        : [],
    [activeTab, calendarSubTab, games, nowEpochSec]
  );

  const allScoped = useMemo(() => filters.collectionId && !group ? [] : collectionGames(games, group),
    [games, group, filters.collectionId]);
  const scopedGames = useMemo(() => filters.releaseScope === "all" ? allScoped :
    allScoped.filter(g => isUnreleasedGame(g, nowEpochSec) === (filters.releaseScope === "upcoming")),
    [allScoped, filters.releaseScope, nowEpochSec]);

  const filteredGames = useMemo(
    () => activeTab === "wishlist"
      ? filterAndSortWishlist(scopedGames, filters, sortMode, nowEpochSec)
      : [],
    [activeTab, scopedGames, filters, sortMode, nowEpochSec]
  );
  const listSummary = useMemo(() => summarizeWishlist(filteredGames, nowEpochSec), [filteredGames, nowEpochSec]);

  return {
    releasedCount, unreleasedCount: games.length - releasedCount,
    recentGames, calendarSections, allScoped, scopedGames, filteredGames, listSummary,
  };
}
