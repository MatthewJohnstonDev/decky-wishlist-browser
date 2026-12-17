import React, { useState, useEffect, useMemo, useRef } from "react";
import { DialogButton, DropdownItem, Focusable, NavEntryPositionPreferences } from "@decky/ui";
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
  isDealStillActive,
  matchesDealThreshold,
  normalizeNewDealsFilter,
  hasDealEnded,
  wasViewed,
  type Change,
  observe,
  type Journal,
} from "./changes";
import { chunkIntoRows, formatPrice, isUnreleasedGame } from "./utils";

const PAGE_SIZE = 30;
const DAY_MS = 86400000;

export type NewDealsTab = "unseen" | "24h" | "7d" | "30d" | "expired";

const NEW_DEALS_TABS: { id: NewDealsTab; label: string; days: number }[] = [
  { id: "unseen", label: "Unseen", days: 0 },
  { id: "24h", label: "Last 24 hours", days: 1 },
  { id: "7d", label: "Last 7 days", days: 7 },
  { id: "30d", label: "Last 30 days", days: 30 },
  { id: "expired", label: "Expired", days: 30 },
];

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

function dealNote(change: Change, expired: boolean) {
  if (expired) return change.priceCents != null && change.currency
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
  const [activeTab, setActiveTab] = useState<NewDealsTab>("unseen");
  const [visitSeenCutoff, setVisitSeenCutoff] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const updateRef = useRef(update);
  updateRef.current = update;

  const now = nowEpochSec ?? Date.now() / 1000;
  const nowMs = now * 1000;
  const effectiveFilter = normalizeNewDealsFilter(filterMode);

  const unseenCutoff = visitSeenCutoff ?? log.seen;
  const dealsByTab = useMemo(() => {
    const byId = new Map(games.map(g => [g.appId, g]));
    const tabs: Record<NewDealsTab, Map<number, { game: WishlistGame; change: Change }>> = {
      unseen: new Map(), "24h": new Map(), "7d": new Map(), "30d": new Map(), expired: new Map(),
    };
    // Events are newest first. Only show the most recent match per game in each range.
    for (const change of log.events) {
      if (change.at < nowMs - 30 * DAY_MS || !matchesDealThreshold(change, effectiveFilter)) continue;
      const game = byId.get(change.appId);
      if (!game) continue;
      const active = isDealStillActive(change, game, now);
      if (!active) {
        if (wasViewed(change, log.seen) && (change.expiredAt || (journal.complete && hasDealEnded(change, game, now))) &&
            !tabs.expired.has(game.appId)) {
          tabs.expired.set(game.appId, { game, change });
        }
        continue;
      }
      for (const { id, days } of NEW_DEALS_TABS) {
        if (id === "expired" || tabs[id].has(game.appId)) continue;
        if (id === "unseen" ? change.at > unseenCutoff : change.at >= nowMs - days * DAY_MS) {
          tabs[id].set(game.appId, { game, change });
        }
      }
    }
    return tabs;
  }, [log.events, log.seen, journal.complete, unseenCutoff, nowMs, now, games, effectiveFilter]);

  const selected = dealsByTab[activeTab];
  // Opening Unseen clears the count for the visit, but only cards that made
  // it through the filter and pagination belong in Expired.
  useEffect(() => {
    if (activeTab === "expired") return;
    let latest = log.seen;
    let position = 0;
    const viewed = new Map<number, number>();
    for (const { change } of selected.values()) {
      if (activeTab === "unseen") latest = Math.max(latest, change.at);
      if (++position > limit || wasViewed(change, log.seen)) continue;
      viewed.set(change.appId, change.at);
    }
    if (!viewed.size && latest === log.seen) return;
    if (activeTab === "unseen") setVisitSeenCutoff(prev => prev ?? log.seen);
    updateRef.current(old => ({
      ...old,
      seen: Math.max(old.seen, latest),
      events: old.events.map(e => {
        if (viewed.get(e.appId) === e.at) return { ...e, viewed: true };
        if (e.at > old.seen && e.at <= latest && e.viewed == null) return { ...e, viewed: false };
        return e;
      }),
    }));
  }, [activeTab, selected, log.seen, limit]);

  const filteredGames = useMemo(() => Array.from(selected.values(), entry => entry.game), [selected]);
  if (gamesRef) {
    gamesRef.current = filteredGames;
  }
  if (revealRef) {
    revealRef.current = (index: number) => {
      if (index >= 0) {
        setLimit(prev => Math.max(prev, Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE));
      }
    };
  }

  const selectTab = (nextTab: NewDealsTab) => {
    if (nextTab === activeTab) return;
    if (activeTab === "unseen") setVisitSeenCutoff(null);
    setActiveTab(nextTab);
    setLimit(PAGE_SIZE);
  };

  const visibleGames = useMemo(
    () => filteredGames.slice(0, limit),
    [filteredGames, limit]
  );
  const rows = useMemo(
    () => chunkIntoRows(visibleGames, cardsPerRow),
    [visibleGames, cardsPerRow]
  );

  const label = filterDescription(effectiveFilter);
  const emptyMessage = activeTab === "expired"
    ? `No expired ${label} from deals you’ve seen in the last 30 days.`
    : activeTab === "unseen"
      ? `No unseen ${label} since your last check. Open or refresh your wishlist later to catch new deals.`
      : activeTab === "24h"
        ? `No active ${label} recorded in the last 24 hours.`
        : activeTab === "7d"
          ? `No active ${label} recorded in the last 7 days.`
          : `No active ${label} recorded in the last 30 days.`;

  return (
    <Focusable
      className="dwb-new-deals-shell"
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      <DropdownItem
        label="Time range"
        rgOptions={NEW_DEALS_TABS.map(tab => {
          const count = dealsByTab[tab.id].size;
          return { data: tab.id, label: count > 0 ? `${tab.label} (${count})` : tab.label };
        })}
        selectedOption={activeTab}
        onChange={(opt: { data: NewDealsTab }) => selectTab(opt.data)}
      />

      {error && <span style={{ color: "#ffb4b4", fontSize: "13px" }}>Couldn’t save deal history. Refresh to retry.</span>}

      {!filteredGames.length ? (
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
          {emptyMessage}
        </div>
      ) : (
        <>
          {rows.map((rowGames, rowIdx) => (
            <Focusable
              key={`new-deals-row-${rowIdx}`}
              flow-children="row"
              navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                gap: "16px",
              }}
            >
              {rowGames.map(game => (
                <GameCard
                  key={game.appId}
                  game={game}
                  dealNote={dealNote(selected.get(game.appId)!.change, activeTab === "expired")}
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

          {filteredGames.length > visibleGames.length && (
            <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
              <DialogButton
                onClick={() => setLimit(limit + PAGE_SIZE)}
                style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
              >
                Load More ({visibleGames.length} of {filteredGames.length})
              </DialogButton>
            </Focusable>
          )}
        </>
      )}
    </Focusable>
  );
}
