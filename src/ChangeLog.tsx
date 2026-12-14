import React, { useState, useEffect, useMemo, useRef } from "react";
import { DialogButton, Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { toaster } from "@decky/api";
import { GameCard } from "./GameCard";
import { DEFAULT_VIEW, type CardView, type HltbDisplayMode, type WishlistGame } from "./types";
import { readDocument, writeDocument } from "./userData";
import { emptyJournal, isNotableDeal, isPriceDropEvent, normalizeNotifyMode, observe, type Journal, type NotifyMode } from "./changes";
import { chunkIntoRows, isUnreleasedGame } from "./utils";

const PAGE_SIZE = 30;

export function useJournal(account: string, ready: boolean, games: WishlistGame[], region: string,
                           prices: string, complete: boolean) {
  const [log, setLog] = useState(emptyJournal);
  const [error, setError] = useState(false);
  const baseline = useRef("");
  const queue = useRef(Promise.resolve());
  const notified = useRef(false);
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
      const mode = normalizeNotifyMode(next.notify);
      if (shouldNotify && !notified.current && mode !== "off") {
        const unseen = next.events.filter(e => isPriceDropEvent(e) && e.at > next.seen);
        const matches = mode === "deals" ? unseen.filter(isNotableDeal) : unseen;
        if (matches.length) {
          notified.current = true;
          const uniqueGames = new Set(matches.map(e => e.appId)).size;
          const lead = matches[0];
          const prefix = lead.historicalLow ? "All-time low · " : lead.nearLow ? "Near low · " : "";
          const singleBody = `${lead.name}: ${prefix}${lead.description}`;
          const body = uniqueGames === 1
            ? singleBody
            : mode === "deals"
              ? `${uniqueGames} notable deals in New Deals`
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
    const activeIds = new Set(games.map(g => g.appId));
    const ids = new Set<number>();
    for (const e of log.events) {
      if (isPriceDropEvent(e) && e.at > log.seen && (!activeIds.size || activeIds.has(e.appId))) {
        ids.add(e.appId);
      }
    }
    return ids.size;
  }, [log.events, log.seen, games]);
  return { log, error, update, unseen };
}

export interface ChangeLogProps {
  journal: ReturnType<typeof useJournal>;
  games: WishlistGame[];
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

export function ChangeLog({
  journal,
  games,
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
  const [days, range] = useState(0);
  const [onlyNotable, setOnlyNotable] = useState(false);
  const [limit, more] = useState(PAGE_SIZE);
  const now = nowEpochSec ?? Date.now() / 1000;

  const { allDeals, notableDeals } = useMemo(() => {
    const cutoff = days ? Date.now() - days * 86400000 : log.seen;
    const byId = new Map(games.map(g => [g.appId, g]));
    const all: WishlistGame[] = [];
    const seenAll = new Set<number>();
    const notable: WishlistGame[] = [];
    const seenNotable = new Set<number>();
    for (const e of log.events) {
      if (!isPriceDropEvent(e) || e.at <= cutoff) continue;
      const game = byId.get(e.appId);
      if (!game) continue;
      if (!seenAll.has(game.appId)) {
        seenAll.add(game.appId);
        all.push(game);
      }
      if (isNotableDeal(e) && !seenNotable.has(game.appId)) {
        seenNotable.add(game.appId);
        notable.push(game);
      }
    }
    return { allDeals: all, notableDeals: notable };
  }, [log.events, log.seen, days, games]);

  const showNotableFilter = notableDeals.length > 0 && notableDeals.length < allDeals.length;
  const filteredGames = onlyNotable && showNotableFilter ? notableDeals : allDeals;
  if (gamesRef) {
    gamesRef.current = filteredGames;
  }
  if (revealRef) {
    revealRef.current = (index: number) => {
      if (index >= 0) {
        more(prev => Math.max(prev, Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE));
      }
    };
  }

  const visibleGames = useMemo(
    () => filteredGames.slice(0, limit),
    [filteredGames, limit]
  );
  const rows = useMemo(
    () => chunkIntoRows(visibleGames, cardsPerRow),
    [visibleGames, cardsPerRow]
  );

  const notifyMode = normalizeNotifyMode(log.notify);
  const notifyLabel = notifyMode === "deals" ? "Good deals" : notifyMode === "all" ? "All drops" : "Off";
  const nextNotify: Record<NotifyMode, Journal["notify"]> = { off: "deals", deals: "all", all: false };
  const chipRow = { display: "flex", flexWrap: "wrap", gap: 8 } as const;
  const chip = (s: string, on: boolean, click: () => void) => (
    <Focusable
      key={s}
      focusClassName="dwb-focused"
      className={"dwb-chip" + (on ? " dwb-chip-active" : "")}
      onClick={click}
      onActivate={click}
    >
      {s}
    </Focusable>
  );

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      <Focusable flow-children="row" style={chipRow}>
        {[0, 7, 30].map(n =>
          chip(n ? n + " days" : "New", days === n, () => {
            range(n);
            setOnlyNotable(false);
            more(PAGE_SIZE);
          })
        )}
        {showNotableFilter &&
          chip("Good deals · " + notableDeals.length, onlyNotable, () => {
            setOnlyNotable(v => !v);
            more(PAGE_SIZE);
          })}
        {chip("Mark all as seen", false, () => {
          setOnlyNotable(false);
          update(old => ({ ...old, seen: Math.max(old.seen, old.events[0]?.at ?? 0) }));
        })}
        {chip("Notify on open · " + notifyLabel, notifyMode !== "off", () =>
          update(old => ({ ...old, notify: nextNotify[notifyMode] }))
        )}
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
          {days
            ? `No near-low deals recorded in the last ${days} days.`
            : "No new near-low deals since your last check. Open or refresh your wishlist later to catch new deals."}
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
                onClick={() => more(limit + PAGE_SIZE)}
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
