import { useCallback, useEffect, useMemo, useState } from "react";
import { call, toaster } from "@decky/api";
import { getSession, publishSettings } from "./browserSession";
import { markNewDealsSeen, useJournal, useNewDealsSince } from "./ChangeLog";
import { countNewDealsByFilter, dealPriceScope, newDealsSections, normalizeNewDealsFilter } from "./changes";
import type { NewDealsFilterMode, WishlistGame, WishlistSettings } from "./types";

interface Options {
  /** Empty for another account's wishlist, which has no deal history of ours. */
  account: string;
  open: boolean;
  ready: boolean;
  games: WishlistGame[];
  country: string;
  settings: WishlistSettings;
  itadConfigured: boolean;
  itadError: string | null;
  nowEpochSec: number;
}

/** The deal history, and what the New Deals tab lists from it. */
export function useNewDeals({
  account, open, ready, games, country, settings, itadConfigured, itadError, nowEpochSec,
}: Options) {
  const savedFilter = normalizeNewDealsFilter(settings.newDealsFilter);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { setShowAll(false); }, [open, account, savedFilter]);
  const filter = open && showAll ? "any" : savedFilter;
  const journal = useJournal(
    account,
    ready,
    games,
    country,
    dealPriceScope(itadConfigured, settings),
    !itadError,
    settings.newDealsFilter,
    settings.newDealsNotify,
    nowEpochSec
  );
  const since = useNewDealsSince(journal.account, journal.log);

  // Every game New Deals lists, in its order.
  const listed = useMemo(() => {
    if (!open || !journal.log?.events?.length) return [];
    return newDealsSections(journal.log, games, filter,
      journal.complete, nowEpochSec, since).flatMap(s => s.deals.map(deal => deal.game));
  }, [open, journal.log, journal.complete, games, filter, nowEpochSec, since]);
  const counts = useMemo(() => open && journal.log
    ? countNewDealsByFilter(journal.log, games, journal.complete, nowEpochSec, since) : undefined,
  [open, journal.log, journal.complete, games, nowEpochSec, since]);

  // The empty-state shortcut only lasts until we leave the tab or explicitly select a filter.
  // Only explicit choices change the setting used by Quick Access and the tab count.
  const chooseFilter = useCallback(async (mode: NewDealsFilterMode) => {
    if (showAll) setShowAll(false);
    const before = getSession().settings;
    if (normalizeNewDealsFilter(before.newDealsFilter) === mode) return;
    publishSettings({ ...before, newDealsFilter: mode });
    try {
      publishSettings(await call<[Partial<WishlistSettings>], WishlistSettings>("save_settings", { newDealsFilter: mode }));
    } catch {
      if (getSession().settings.newDealsFilter === mode) publishSettings({ ...getSession().settings, newDealsFilter: before.newDealsFilter });
      toaster.toast({ title: "Wishlist Browser", body: "Couldn’t save the New Deals filter." });
    }
  }, [showAll]);
  const markSeen = () => markNewDealsSeen(journal.account, journal.log);

  return { journal, listed, counts, filter, showAllDrops: () => setShowAll(true), chooseFilter, markSeen };
}
