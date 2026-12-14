import React, { useState, useEffect, useRef } from "react";
import { DialogButton, Focusable } from "@decky/ui";
import { toaster } from "@decky/api";
import type { WishlistGame } from "./types";
import { readDocument, writeDocument } from "./userData";
import { emptyJournal, isNotableDeal, isPriceDropEvent, normalizeNotifyMode, observe, type Journal, type NotifyMode } from "./changes";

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
          const singleBody = `${lead.name}: ${lead.historicalLow ? "All-time low · " + lead.description : lead.description}`;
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
  return { log, error, update, unseen: log.events.filter(e => isPriceDropEvent(e) && e.at > log.seen).length };
}

export function ChangeLog({ journal, games, open, gamesRef }: { journal: ReturnType<typeof useJournal>;
    games: WishlistGame[]; open: (g: WishlistGame) => void; gamesRef?: React.MutableRefObject<WishlistGame[]> }) {
  const { log, update, error } = journal;
  const [days, range] = useState(0);
  const [onlyNotable, setOnlyNotable] = useState(false);
  const [limit, more] = useState(40);
  const events = log.events.filter(e => isPriceDropEvent(e) && e.at > (days ? Date.now() - days * 86400000 : log.seen));
  const byId = new Map(games.map(g => [g.appId, g]));
  const notableCount = events.filter(isNotableDeal).length;
  const showNotableFilter = notableCount > 0 && notableCount < events.length;
  const filtered = onlyNotable && showNotableFilter ? events.filter(isNotableDeal) : events;
  if (gamesRef) {
    const seenIds = new Set<number>();
    const list: WishlistGame[] = [];
    for (const e of filtered) {
      if (seenIds.has(e.appId)) continue;
      const g = byId.get(e.appId);
      if (g) {
        seenIds.add(e.appId);
        list.push(g);
      }
    }
    gamesRef.current = list;
  }
  const notifyMode = normalizeNotifyMode(log.notify);
  const notifyLabel = notifyMode === "deals" ? "Good deals" : notifyMode === "all" ? "All drops" : "Off";
  const nextNotify: Record<NotifyMode, Journal["notify"]> = { off: "deals", deals: "all", all: false };
  const row = { display: "flex", flexWrap: "wrap", gap: 8 } as const;
  const chip = (s: string, on: boolean, click: () => void) => <Focusable key={s} focusClassName="dwb-focused"
    className={"dwb-chip" + (on ? " dwb-chip-active" : "")} onClick={click} onActivate={click}>{s}</Focusable>;
  return <Focusable flow-children="column" style={{ display: "grid", gap: 12 }}>
    <Focusable flow-children="row" style={row}>
      {[0, 7, 30].map(n => chip(n ? n + " days" : "New", days === n, () => { range(n); setOnlyNotable(false); more(40); }))}
      {showNotableFilter && chip("Good deals · " + notableCount, onlyNotable, () => { setOnlyNotable(v => !v); more(40); })}
      {chip("Mark all as seen", false, () => { setOnlyNotable(false); update(old => ({ ...old, seen: Math.max(old.seen, old.events[0]?.at ?? 0) })); })}
      {chip("Notify on open · " + notifyLabel, notifyMode !== "off", () => update(old => ({ ...old, notify: nextNotify[notifyMode] })))}
    </Focusable>
    {error && <span>Couldn’t save deal history. Refresh to retry.</span>}
    {!filtered.length && <p>{days
      ? `No price drops recorded in the last ${days} days.`
      : "No new price drops since your last check. Open or refresh your wishlist later to catch new deals."}</p>}
    {filtered.slice(0, limit).map((e, i) => {
      const game = byId.get(e.appId);
      return <DialogButton key={`${e.at}-${e.appId}-${i}`} data-dwb-appid={e.appId} disabled={!game} onClick={() => game && open(game)}
        style={{ textAlign: "left", whiteSpace: "normal", display: "flex", alignItems: "center", gap: 14 }}>
        {game?.headerImage && <img width={115} alt="" src={game.headerImage} />}
        <span>
          <strong>{e.name}</strong>
          {e.historicalLow && <span style={{ marginLeft: 8, color: "#66c0f4", fontSize: "0.85em", fontWeight: 600 }}>All-time low</span>}
          {!game && <span style={{ marginLeft: 8, color: "#8f98a0", fontSize: "0.85em" }}>Removed from wishlist</span>}
          <br />
          {e.description}
        </span>
        <small style={{ marginLeft: "auto", whiteSpace: "nowrap" }}>{new Date(e.at).toLocaleDateString()}</small>
      </DialogButton>;
    })}
    {filtered.length > limit && <DialogButton onClick={() => more(limit + 40)}>Show more deals</DialogButton>}
  </Focusable>;
}
