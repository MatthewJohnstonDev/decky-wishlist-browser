import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { DialogButton, Focusable, GamepadButton, NavEntryPositionPreferences } from "@decky/ui";
import { toaster } from "@decky/api";
import { GameCard } from "./GameCard";
import { focusGamepadElement } from "./gamepadFocus";
import {
  DEFAULT_VIEW,
  type CardView,
  type HltbDisplayMode,
  type NewDealsFilterMode,
  type NewDealsNotifyMode,
  type WishlistGame,
} from "./types";
import { readDocument, writeDocument } from "./userData";
import {
  emptyJournal,
  isDealStillActive,
  isPriceDropEvent,
  matchesDealThreshold,
  normalizeNewDealsFilter,
  normalizeNotifyMode,
  observe,
  type Journal,
} from "./changes";
import { chunkIntoRows, isUnreleasedGame } from "./utils";

const PAGE_SIZE = 30;
const DAY_MS = 86400000;

export type NewDealsTab = "unseen" | "24h" | "7d" | "30d";

const NEW_DEALS_TABS: { id: NewDealsTab; label: string; days: number }[] = [
  { id: "unseen", label: "Unseen", days: 0 },
  { id: "24h", label: "Last 24 hours", days: 1 },
  { id: "7d", label: "Last 7 days", days: 7 },
  { id: "30d", label: "Last 30 days", days: 30 },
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
  const queue = useRef(Promise.resolve());
  const notified = useRef(false);
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const notifyModeRef = useRef(notifyMode);
  notifyModeRef.current = notifyMode;
  const nowSecRef = useRef(nowEpochSec);
  nowSecRef.current = nowEpochSec;

  useEffect(() => {
    baseline.current = "";
    notified.current = false;
    setLog(emptyJournal());
    setError(false);
  }, [account]);

  const update = (change: (old: Journal) => Journal, shouldNotify = false) => {
    if (!account) return;
    queue.current = queue.current.then(async () => {
      const { revision, data } = await readDocument(account, "changes", emptyJournal);
      const next = change(data);
      if (JSON.stringify(next) !== JSON.stringify(data))
        await writeDocument(account, "changes", revision, next);
      setError(false);
      setLog(next);
      const mode = normalizeNotifyMode(notifyModeRef.current);
      if (shouldNotify && !notified.current && mode !== "off") {
        const nowSec = nowSecRef.current ?? Date.now() / 1000;
        const byId = new Map(gamesRef.current.map(g => [g.appId, g]));
        const matches = next.events.filter(
          e => e.at > next.seen && matchesDealThreshold(e, mode) && isDealStillActive(e, byId.get(e.appId), nowSec)
        );
        if (matches.length) {
          notified.current = true;
          const uniqueGames = new Set(matches.map(e => e.appId)).size;
          const lead = matches[0];
          const prefix = lead.historicalLow ? "All-time low · " : lead.nearLow ? "Near low · " : "";
          const singleBody = `${lead.name}: ${prefix}${lead.description}`;
          const body = uniqueGames === 1
            ? singleBody
            : mode === "all_time_low"
              ? `${uniqueGames} new all-time lows in New Deals`
              : mode === "near_low"
                ? `${uniqueGames} near-low deals in New Deals`
                : `${uniqueGames} new price drops in New Deals`;
          toaster.toast({ title: "Wishlist Browser", body });
        }
      }
    }).catch(() => { baseline.current = ""; setError(true); });
  };

  useEffect(() => {
    if (!account || !ready) return;
    // HLTB and review metadata arrive in batches. Only write when price-tracked fields change.
    const timer = setTimeout(() => {
      const key = JSON.stringify([account, region, prices, complete, games.map(g =>
        [g.appId, g.name, g.isFree, g.priceCents, g.originalPriceCents, g.discountPct, g.currency,
          g.discountEndDate, g.itad?.current?.priceCents, g.itad?.current?.currency,
          g.itad?.current?.shopName, g.itad?.current?.expiry, g.itad?.lowest?.priceCents,
          g.itad?.lowest?.currency])]);
      if (key === baseline.current) return;
      baseline.current = key;
      update(old => games.length ? observe(old, games, region, prices, complete, Date.now()) : old, true);
    }, baseline.current ? 350 : 0);
    return () => clearTimeout(timer);
  }, [account, ready, games, region, prices, complete]);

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

  return { log, error, update, unseen };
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
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const pendingTabFocusRef = useRef<number | null>(null);
  const markedThroughRef = useRef(0);
  const updateRef = useRef(update);
  updateRef.current = update;

  const now = nowEpochSec ?? Date.now() / 1000;
  const nowMs = now * 1000;
  const effectiveFilter = normalizeNewDealsFilter(filterMode);

  const latestEventAt = useMemo(() => {
    let maxAt = 0;
    for (const e of log.events) {
      if (isPriceDropEvent(e) && e.at > maxAt) maxAt = e.at;
    }
    return maxAt;
  }, [log.events]);

  // Opening the Unseen tab marks all current deals as seen while keeping this visit's unseen deals visible.
  useEffect(() => {
    if (activeTab !== "unseen") return;
    if (latestEventAt <= log.seen || latestEventAt <= markedThroughRef.current) return;
    markedThroughRef.current = latestEventAt;
    setVisitSeenCutoff(prev => (prev === null ? log.seen : prev));
    updateRef.current(old => {
      let maxAt = old.seen;
      for (const e of old.events) {
        if (isPriceDropEvent(e) && e.at > maxAt) maxAt = e.at;
      }
      return maxAt > old.seen ? { ...old, seen: maxAt } : old;
    });
  }, [activeTab, latestEventAt, log.seen]);

  const unseenCutoff = visitSeenCutoff ?? log.seen;

  const dealsByTab = useMemo(() => {
    const byId = new Map(games.map(g => [g.appId, g]));
    const cutoffs: Record<NewDealsTab, number> = {
      unseen: unseenCutoff,
      "24h": nowMs - DAY_MS,
      "7d": nowMs - 7 * DAY_MS,
      "30d": nowMs - 30 * DAY_MS,
    };
    const out: Record<NewDealsTab, WishlistGame[]> = {
      unseen: [],
      "24h": [],
      "7d": [],
      "30d": [],
    };
    const seenIds: Record<NewDealsTab, Set<number>> = {
      unseen: new Set(),
      "24h": new Set(),
      "7d": new Set(),
      "30d": new Set(),
    };
    for (const e of log.events) {
      if (!matchesDealThreshold(e, effectiveFilter)) continue;
      const game = byId.get(e.appId);
      if (!game || !isDealStillActive(e, game, now)) continue;
      if (e.at > cutoffs.unseen && !seenIds.unseen.has(game.appId)) {
        seenIds.unseen.add(game.appId);
        out.unseen.push(game);
      }
      if (e.at >= cutoffs["24h"] && !seenIds["24h"].has(game.appId)) {
        seenIds["24h"].add(game.appId);
        out["24h"].push(game);
      }
      if (e.at >= cutoffs["7d"] && !seenIds["7d"].has(game.appId)) {
        seenIds["7d"].add(game.appId);
        out["7d"].push(game);
      }
      if (e.at >= cutoffs["30d"] && !seenIds["30d"].has(game.appId)) {
        seenIds["30d"].add(game.appId);
        out["30d"].push(game);
      }
    }
    return out;
  }, [log.events, unseenCutoff, nowMs, now, games, effectiveFilter]);

  const filteredGames = dealsByTab[activeTab];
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

  const selectTab = (nextTab: NewDealsTab, focusIndex?: number) => {
    if (nextTab === activeTab) return;
    if (activeTab === "unseen" && nextTab !== "unseen") {
      setVisitSeenCutoff(null);
    }
    if (typeof focusIndex === "number") {
      pendingTabFocusRef.current = focusIndex;
      const target = tabsRef.current?.querySelectorAll<HTMLElement>(".dwb-deals-tab")[focusIndex];
      if (target) focusGamepadElement(null, target);
    }
    setActiveTab(nextTab);
    setLimit(PAGE_SIZE);
  };

  useLayoutEffect(() => {
    const idx = pendingTabFocusRef.current;
    if (idx === null) return;
    pendingTabFocusRef.current = null;
    const target = tabsRef.current?.querySelectorAll<HTMLElement>(".dwb-deals-tab")[idx];
    if (target?.isConnected) focusGamepadElement(null, target);
  }, [activeTab]);

  const handleButtonDown = (event: any) => {
    const button = event?.detail?.button;
    const isRepeat = event?.detail?.is_repeat;
    const lb = typeof GamepadButton?.BUMPER_LEFT === "number" ? GamepadButton.BUMPER_LEFT : 5;
    const rb = typeof GamepadButton?.BUMPER_RIGHT === "number" ? GamepadButton.BUMPER_RIGHT : 6;
    if (button !== lb && button !== rb) return;
    event.stopPropagation?.();
    event.preventDefault?.();
    if (isRepeat) return;
    const currentIndex = NEW_DEALS_TABS.findIndex(t => t.id === activeTab);
    const step = button === lb ? -1 : 1;
    const nextIndex = (currentIndex + step + NEW_DEALS_TABS.length) % NEW_DEALS_TABS.length;
    selectTab(NEW_DEALS_TABS[nextIndex].id, nextIndex);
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
  const emptyMessage =
    activeTab === "unseen"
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
      onButtonDown={handleButtonDown}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      <Focusable
        ref={tabsRef}
        className="dwb-deals-tabs"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      >
        <span className="dwb-bumper" aria-label="Previous range">LB</span>
        <div className="dwb-deals-tab-list">
          {NEW_DEALS_TABS.map(tab => {
            const active = activeTab === tab.id;
            const count = dealsByTab[tab.id].length;
            return (
              <Focusable
                key={tab.id}
                className={`dwb-deals-tab${active ? " is-active" : ""}`}
                focusClassName="dwb-focused"
                aria-selected={active}
                onActivate={() => selectTab(tab.id)}
                onClick={() => selectTab(tab.id)}
                onGamepadFocus={e => (e.currentTarget as HTMLElement | null)?.scrollIntoView?.({ block: "nearest", inline: "nearest" })}
              >
                {count > 0 ? `${tab.label} (${count})` : tab.label}
              </Focusable>
            );
          })}
        </div>
        <span className="dwb-bumper" aria-label="Next range">RB</span>
      </Focusable>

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
