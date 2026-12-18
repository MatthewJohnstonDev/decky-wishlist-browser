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
import { getSession, updateSession, useSessionField } from "./browserSession";
import {
  emptyJournal,
  isDealStillActive,
  matchesDealThreshold,
  newDealsSections,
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

  return { account, log, error, update, unseen, complete };
}

/** Deals found after this time are listed as new. It holds still for the visit while the seen time advances. */
export function useNewDealsSince(account: string, log: Journal): number {
  const [since] = useSessionField("newDealsSince");
  return since?.account === account ? since.at : log.seen;
}

/** Move everything listed as new into the earlier days, without waiting for the next visit. */
export function markNewDealsSeen(account: string, log: Journal) {
  if (!account) return;
  const at = log.events.reduce((latest, e) => Math.max(latest, e.at), log.seen);
  updateSession({ newDealsSince: { account, at } });
}

export interface ChangeLogProps {
  journal: ReturnType<typeof useJournal>;
  games: WishlistGame[];
  filterMode?: NewDealsFilterMode;
  onFilterChange?: (mode: NewDealsFilterMode) => void;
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

const FILTERS: { mode: NewDealsFilterMode; label: string }[] = [
  { mode: "any", label: "Any price drop" },
  { mode: "near_low", label: "Near low" },
  { mode: "all_time_low", label: "All-time low" },
];

/** R3 steps through the filters: Any → Near low → All-time low → Any. */
export function nextNewDealsFilter(current: unknown): NewDealsFilterMode {
  const index = FILTERS.findIndex(({ mode }) => mode === normalizeNewDealsFilter(current));
  return FILTERS[(index + 1) % FILTERS.length].mode;
}

function filterDescription(mode: NewDealsFilterMode): string {
  if (mode === "all_time_low") return "all-time lows";
  if (mode === "any") return "price drops";
  return "near-low deals";
}

export function ChangeLog({
  journal,
  games,
  filterMode = "near_low",
  onFilterChange,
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
  const { account, log, update, error } = journal;
  const [limit, setLimit] = useState(PAGE_SIZE);
  const newAfter = useNewDealsSince(account, log);
  const updateRef = useRef(update);
  updateRef.current = update;

  const now = nowEpochSec ?? Date.now() / 1000;
  const effectiveFilter = normalizeNewDealsFilter(filterMode);

  const sections = useMemo(
    () => newDealsSections(log, games, effectiveFilter, journal.complete, now, newAfter),
    [log, games, effectiveFilter, journal.complete, now, newAfter]
  );
  const deals = useMemo(() => sections.flatMap(section => section.deals), [sections]);
  const fresh = sections[0]?.kind === "new" ? sections[0] : undefined;
  const counts = useMemo(() => new Map(FILTERS.map(({ mode }) => [mode, mode === effectiveFilter
    ? deals.length
    : newDealsSections(log, games, mode, journal.complete, now, newAfter).reduce((n, s) => n + s.deals.length, 0)])),
  [deals, log, games, effectiveFilter, journal.complete, now, newAfter]);
  const shownFilter = useRef(effectiveFilter);
  useEffect(() => {
    if (shownFilter.current === effectiveFilter) return;
    shownFilter.current = effectiveFilter;
    setLimit(PAGE_SIZE);
  }, [effectiveFilter]);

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
    // Pin what counts as new before the seen time moves past it.
    const since = getSession().newDealsSince;
    if (account && since?.account !== account) updateSession({ newDealsSince: { account, at: log.seen } });
    updateRef.current(old => ({
      ...old,
      seen: Math.max(old.seen, latest),
      events: old.events.map(e => {
        if (viewed.get(e.appId) === e.at) return { ...e, viewed: true };
        if (e.at > old.seen && e.at <= latest && e.viewed == null) return { ...e, viewed: false };
        return e;
      }),
    }));
  }, [deals, log.seen, limit, account]);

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

  const visibleSections = useMemo(() => {
    let remaining = limit;
    return sections.flatMap(section => {
      const shown = section.deals.slice(0, remaining);
      remaining -= shown.length;
      return shown.length ? [{ ...section, shown: shown.length, rows: chunkIntoRows(shown, cardsPerRow) }] : [];
    });
  }, [sections, limit, cardsPerRow]);

  const label = filterDescription(effectiveFilter);
  const pill = (shown: number, total: number, accent = false) => (
    <span
      style={{
        fontSize: "11px",
        fontWeight: 700,
        color: accent ? "#ffffff" : "#a7b6c4",
        backgroundColor: accent ? "#1a9fff" : "rgba(255, 255, 255, 0.08)",
        padding: "2px 8px",
        borderRadius: "999px",
      }}
    >
      {shown < total ? `${shown} of ${total}` : total}
    </span>
  );
  const caughtUp = (
    <div
      key="caught-up"
      style={{ display: "flex", alignItems: "center", gap: "12px", color: "#8fa3b5", fontSize: "13px", margin: "4px 0" }}
    >
      <span style={{ flex: 1, height: "1px", backgroundColor: "rgba(255,255,255,0.12)" }} />
      <span>{fresh ? "You’re caught up · Earlier deals" : `You’re caught up · No new ${label} since your last visit`}</span>
      <span style={{ flex: 1, height: "1px", backgroundColor: "rgba(255,255,255,0.12)" }} />
    </div>
  );

  return (
    <Focusable
      className="dwb-new-deals-shell"
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {onFilterChange && (
        <Focusable flow-children="row" style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {FILTERS.map(({ mode, label }) => (
            <Focusable
              key={mode}
              className={"dwb-chip" + (mode === effectiveFilter ? " dwb-chip-active" : "")}
              focusClassName="dwb-focused"
              aria-pressed={mode === effectiveFilter}
              onActivate={() => onFilterChange(mode)}
              onClick={() => onFilterChange(mode)}
            >
              {label} ({counts.get(mode)})
              {mode === effectiveFilter && <span className="dwb-bumper dwb-bumper-hint" aria-label="Right stick click">R3</span>}
            </Focusable>
          ))}
        </Focusable>
      )}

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
          No {label} in the last 30 days. Open or refresh your wishlist later to catch new deals.
        </div>
      ) : (
        <>
          {!fresh && caughtUp}
          {visibleSections.map(section => (
            <React.Fragment key={section.key}>
              {fresh && section === visibleSections[1] && caughtUp}
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span
                    data-section={section.kind}
                    style={{ fontSize: section.kind === "new" ? "18px" : "16px", fontWeight: 700, color: "#ffffff" }}
                  >
                    {section.title}
                  </span>
                  {pill(section.shown, section.deals.length, section.kind === "new")}
                  {section.kind === "new" && (
                    // Touch only. Controllers press X, so focus never lands on a button that disappears.
                    <div
                      className="dwb-chip"
                      style={{ marginLeft: "auto" }}
                      onClick={() => markNewDealsSeen(account, log)}
                    >
                      Mark all seen <span className="dwb-bumper dwb-bumper-hint" aria-label="X button">X</span>
                    </div>
                  )}
                </div>
                {section.rows.map((row, rowIdx) => (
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
            </React.Fragment>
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
