import React, { useState, useEffect, useMemo, useRef } from "react";
import { DialogButton, Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { GameCard } from "./GameCard";
import {
  DEFAULT_VIEW,
  type CardView,
  type HltbDisplayMode,
  type NewDealsFilterMode,
  type NewDealsNotifyMode,
  type WishlistGame,
} from "./types";
import { updateJournal } from "./dealJournal";
import {
  emptyJournal,
  groupDealsByDay,
  isDealStillActive,
  matchesDealThreshold,
  normalizeNewDealsFilter,
  wasViewed,
  type Change,
  observe,
  type Journal,
} from "./changes";
import { chunkIntoRows, formatPrice, isUnreleasedGame } from "./utils";

const PAGE_SIZE = 30;

export function useJournal(
  account: string,
  ready: boolean,
  games: WishlistGame[],
  region: string,
  prices: string,
  complete: boolean,
  filterMode: NewDealsFilterMode = "near_low",
  notifyMode: NewDealsNotifyMode = "off",
  nowEpochSec?: number
) {
  const [log, setLog] = useState(emptyJournal);
  const [error, setError] = useState(false);
  const baseline = useRef("");
  const accountRef = useRef(account);
  accountRef.current = account;

  useEffect(() => {
    baseline.current = "";
    setLog(emptyJournal());
    setError(false);
  }, [account]);

  const update = (change: (old: Journal) => Journal, shouldNotify = false) => {
    if (!account) return;
    const current = () => accountRef.current === account;
    void updateJournal(account, change, shouldNotify && complete
      ? { games, mode: notifyMode, nowSec: Date.now() / 1000 }
      : undefined, current).then(next => {
      if (!next || !current()) return;
      setError(false);
      setLog(next);
    }).catch(() => {
      if (!current()) return;
      baseline.current = "";
      setError(true);
    });
  };

  useEffect(() => {
    if (!account || !ready) return;
    // HLTB and review metadata arrive in batches. Only write when price-tracked fields change.
    const timer = setTimeout(() => {
      const key = JSON.stringify([account, region, prices, complete, notifyMode, games.map(g =>
        [g.appId, g.name, g.isFree, g.priceCents, g.originalPriceCents, g.discountPct, g.currency,
          g.discountEndDate, g.itad?.current?.priceCents, g.itad?.current?.currency,
          g.itad?.current?.shopName, g.itad?.current?.expiry, g.itad?.lowest?.priceCents,
          g.itad?.lowest?.currency])]);
      if (key === baseline.current) return;
      baseline.current = key;
      update(old => games.length ? observe(old, games, region, prices, complete, Date.now()) : old, true);
    }, baseline.current ? 350 : 0);
    return () => clearTimeout(timer);
  }, [account, ready, games, region, prices, complete, notifyMode]);

  const unseen = useMemo(() => {
    if (!games.length) return 0;
    const nowSec = nowEpochSec ?? Date.now() / 1000;
    const byId = new Map(games.map(g => [g.appId, g]));
    const mode = normalizeNewDealsFilter(filterMode);
    const ids = new Set<number>();
    for (const e of log.events) {
      if (e.at <= log.seen) continue;
      if (!matchesDealThreshold(e, mode)) continue;
      if (!isDealStillActive(e, byId.get(e.appId), nowSec)) continue;
      ids.add(e.appId);
    }
    return ids.size;
  }, [log.events, log.seen, games, filterMode, nowEpochSec]);

  return { log, error, update, unseen, complete };
}

export interface ChangeLogProps {
  journal: ReturnType<typeof useJournal>;
  games: WishlistGame[];
  filterMode?: NewDealsFilterMode;
  country?: string;
  hltbDisplay?: HltbDisplayMode;
  view?: CardView;
  cardsPerRow?: number;
  nowEpochSec?: number;
  open: (g: WishlistGame) => void;
  onOpenStore?: (g: WishlistGame) => void;
  onSimilar?: (g: WishlistGame) => void;
  onCollections?: (g: WishlistGame) => void;
  onRemoveOrIgnore?: (g: WishlistGame) => void;
  registerCardElement?: (appId: number, el: HTMLDivElement | null) => void;
  registerCardNav?: (appId: number, handle: any) => void;
  gamesRef?: React.MutableRefObject<WishlistGame[]>;
  revealRef?: React.MutableRefObject<((index: number) => void) | null>;
}

function dealNote(change: Change, ended: boolean) {
  if (ended) return change.priceCents != null && change.currency
    ? `Expired · Was ${formatPrice(change.priceCents, change.currency)}` : "Expired";
  if (change.previousLowCents != null && change.currency) {
    return `Previous low ${formatPrice(change.previousLowCents, change.currency)}`;
  }
}

const noopStore = () => {};

function filterDescription(mode: NewDealsFilterMode): string {
  if (mode === "all_time_low") return "all-time lows";
  if (mode === "any") return "price drops";
  return "near-low deals";
}

export function ChangeLog({
  journal,
  games,
  filterMode = "near_low",
  country = "US",
  hltbDisplay = "main",
  view = DEFAULT_VIEW,
  cardsPerRow = 3,
  nowEpochSec,
  open,
  onOpenStore = noopStore,
  onSimilar,
  onCollections,
  onRemoveOrIgnore,
  registerCardElement,
  registerCardNav,
  gamesRef,
  revealRef,
}: ChangeLogProps) {
  const { log, update, error } = journal;
  const [limit, setLimit] = useState(PAGE_SIZE);
  const updateRef = useRef(update);
  updateRef.current = update;

  const now = nowEpochSec ?? Date.now() / 1000;
  const effectiveFilter = normalizeNewDealsFilter(filterMode);

  const days = useMemo(
    () => groupDealsByDay(log, games, effectiveFilter, journal.complete, now),
    [log, games, effectiveFilter, journal.complete, now]
  );
  const deals = useMemo(() => days.flatMap(day => day.deals), [days]);
  // Opening the list clears the count, but only cards that made it through
  // the filter and pagination stay listed once their deal ends.
  useEffect(() => {
    let latest = log.seen;
    const viewed = new Map<number, number>();
    deals.forEach(({ change }, index) => {
      latest = Math.max(latest, change.at);
      if (index < limit && !wasViewed(change, log.seen)) viewed.set(change.appId, change.at);
    });
    if (!viewed.size && latest === log.seen) return;
    updateRef.current(old => ({
      ...old,
      seen: Math.max(old.seen, latest),
      events: old.events.map(e => {
        if (viewed.get(e.appId) === e.at) return { ...e, viewed: true };
        if (e.at > old.seen && e.at <= latest && e.viewed == null) return { ...e, viewed: false };
        return e;
      }),
    }));
  }, [deals, log.seen, limit]);

  if (gamesRef) {
    gamesRef.current = deals.map(deal => deal.game);
  }
  if (revealRef) {
    revealRef.current = (index: number) => {
      if (index >= 0) {
        setLimit(prev => Math.max(prev, Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE));
      }
    };
  }

  const visibleDays = useMemo(() => {
    let remaining = limit;
    return days.flatMap(day => {
      const shown = day.deals.slice(0, remaining);
      remaining -= shown.length;
      return shown.length ? [{ ...day, rows: chunkIntoRows(shown, cardsPerRow) }] : [];
    });
  }, [days, limit, cardsPerRow]);

  return (
    <Focusable
      className="dwb-new-deals-shell"
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {error && <span style={{ color: "#ffb4b4", fontSize: "13px" }}>Couldn’t save deal history. Refresh to retry.</span>}

      {!deals.length ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "10px",
            padding: "28px",
            maxWidth: "560px",
            margin: "24px auto",
            textAlign: "center",
            color: "#c6d4df",
            fontSize: "13.5px",
            lineHeight: 1.5,
          }}
        >
          No {filterDescription(effectiveFilter)} seen in the last 30 days. Open or refresh your wishlist later to catch new deals.
        </div>
      ) : (
        <>
          {visibleDays.map(day => (
            <div key={day.key} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ fontSize: "16px", fontWeight: 700, color: "#ffffff" }}>{day.title}</span>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    color: "#66c0f4",
                    backgroundColor: "rgba(102, 192, 244, 0.14)",
                    padding: "2px 8px",
                    borderRadius: "999px",
                  }}
                >
                  {day.deals.length}
                </span>
              </div>
              {day.rows.map((row, rowIdx) => (
                <Focusable
                  key={rowIdx}
                  flow-children="row"
                  navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                  style={{
                    display: "grid",
                    gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                    gap: "16px",
                  }}
                >
                  {row.map(({ game, change, ended }) => (
                    <GameCard
                      key={game.appId}
                      game={game}
                      dealNote={dealNote(change, ended)}
                      dealEnded={ended}
                      calendar={isUnreleasedGame(game, now) ? "upcoming" : undefined}
                      country={country}
                      hltbDisplay={hltbDisplay}
                      view={view}
                      nowEpochSec={now}
                      onOpenDetails={open}
                      onOpenStore={onOpenStore}
                      onSimilar={onSimilar}
                      onCollections={onCollections}
                      onRemoveOrIgnore={onRemoveOrIgnore}
                      registerCardElement={registerCardElement}
                      registerCardNav={registerCardNav}
                    />
                  ))}
                </Focusable>
              ))}
            </div>
          ))}

          {deals.length > limit && (
            <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
              <DialogButton
                onClick={() => setLimit(limit + PAGE_SIZE)}
                style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
              >
                Load More ({limit} of {deals.length})
              </DialogButton>
            </Focusable>
          )}
        </>
      )}
    </Focusable>
  );
}
