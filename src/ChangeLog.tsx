import React, { useState, useEffect, useRef } from "react";
import { DialogButton, Focusable } from "@decky/ui";
import { toaster } from "@decky/api";
import type { WishlistGame } from "./types";
import { readDocument, writeDocument } from "./userData";
import { emptyJournal, isNotableDeal, normalizeNotifyMode, observe, type Journal, type NotifyMode } from "./changes";

export function useJournal(account: string, ready: boolean, games: WishlistGame[], region: string,
                           prices: string, complete: boolean, familyReady: boolean) {
  const [log, setLog] = useState(emptyJournal);
  const [error, setError] = useState(false);
  const baseline = useRef("");
  const queue = useRef(Promise.resolve());
  const notified = useRef(false);
  const update = (change: (old: Journal) => Journal) => {
    if (!account) return;
    queue.current = queue.current.then(async () => {
      const { revision, data } = await readDocument(account, "changes", emptyJournal);
      const next = change(data);
      if (JSON.stringify(next) !== JSON.stringify(data))
        await writeDocument(account, "changes", revision, next);
      setError(false);
      setLog(next);
      const mode = normalizeNotifyMode(data.notify);
      if (!notified.current && mode !== "off") {
        const unseen = next.events.filter(e => e.at > next.seen);
        const matches = mode === "deals" ? unseen.filter(isNotableDeal) : unseen;
        if (matches.length) {
          notified.current = true;
          const uniqueGames = new Set(matches.map(e => e.appId)).size;
          const body = mode === "deals"
            ? (uniqueGames === 1
                ? `${matches[0].name}: ${matches[0].kind === "Historical lows" ? "New all-time low · " + matches[0].description : matches[0].description}`
                : `${uniqueGames} notable deals in What’s Changed`)
            : `${matches.length} unseen ${matches.length === 1 ? "change" : "changes"}`;
          toaster.toast({ title: "Wishlist Browser", body });
        }
      }
    }).catch(() => { baseline.current = ""; setError(true); });
  };
  useEffect(() => {
    if (!account || !ready) return;
    // HLTB and review metadata arrive in batches. Only write when tracked fields change.
    const timer = setTimeout(() => {
      const key = JSON.stringify([region, prices, complete, familyReady, games.map(g =>
        [g.appId, g.priceCents, g.currency, g.discountEndDate, g.itad?.current?.priceCents,
          g.itad?.current?.expiry, g.itad?.lowest?.priceCents, g.itad?.bundles, g.deckCategory,
          g.familyCopies, g.isComingSoon, g.releaseDate, g.releaseText])]);
      if (key === baseline.current) return;
      baseline.current = key;
      update(old => games.length ? observe(old, games, region, prices, complete, familyReady, Date.now()) : old);
    }, baseline.current ? 350 : 0);
    return () => clearTimeout(timer);
  }, [account, ready, games, region, prices, complete, familyReady]);
  return { log, error, update, unseen: log.events.filter(e => e.at > log.seen).length };
}

export function ChangeLog({ journal, games, open }: { journal: ReturnType<typeof useJournal>;
    games: WishlistGame[]; open: (g: WishlistGame) => void }) {
  const { log, update, error } = journal;
  const [days, range] = useState(0);
  const [category, choose] = useState("");
  const [limit, more] = useState(40);
  const events = log.events.filter(e => e.at > (days ? Date.now() - days * 86400000 : log.seen));
  const byId = new Map(games.map(g => [g.appId, g]));
  const notableCount = events.filter(isNotableDeal).length;
  const filtered = events.filter(e => !category || (category === "__deals__" ? isNotableDeal(e) : e.kind === category));
  const notifyMode = normalizeNotifyMode(log.notify);
  const notifyLabel = notifyMode === "deals" ? "Good deals" : notifyMode === "all" ? "All" : "Off";
  const nextNotify: Record<NotifyMode, Journal["notify"]> = { off: "deals", deals: "all", all: false };
  const row = { display: "flex", flexWrap: "wrap", gap: 8 } as const;
  const chip = (s: string, on: boolean, click: () => void) => <Focusable key={s} focusClassName="dwb-focused"
    className={"dwb-chip" + (on ? " dwb-chip-active" : "")} onClick={click} onActivate={click}>{s}</Focusable>;
  return <Focusable flow-children="column" style={{ display: "grid", gap: 12 }}>
    <Focusable flow-children="row" style={row}>
      {[0, 7, 30].map(n => chip(n ? n + " days" : "Unseen", days === n, () => { range(n); choose(""); more(40); }))}
      {chip("Mark all as seen", false, () => { choose(""); update(old => ({ ...old, seen: log.events[0]?.at ?? old.seen })); })}
      {chip("Notify on open · " + notifyLabel, notifyMode !== "off", () => update(old => ({ ...old, notify: nextNotify[notifyMode] })))}
    </Focusable>
    {error && <span>Couldn’t save change history. Refresh to retry.</span>}
    <Focusable flow-children="row" style={row}>
      {chip("All · " + events.length, category === "", () => { choose(""); more(40); })}
      {notableCount > 0 && chip("Good deals · " + notableCount, category === "__deals__", () => { choose("__deals__"); more(40); })}
      {[...new Set(events.map(e => e.kind))].map(k => chip(k + " · " +
        events.filter(e => e.kind === k).length, k === category, () => { choose(k); more(40); }))}
    </Focusable>
    {!filtered.length && <p>No changes in this view. Open or refresh your wishlist later to compare with the last successful check.</p>}
    {filtered.slice(0, limit).map((e, i) => {
      const game = byId.get(e.appId);
      return <DialogButton key={i} data-dwb-appid={e.appId} disabled={!game} onClick={() => game && open(game)}
        style={{ textAlign: "left", whiteSpace: "normal", display: "flex", alignItems: "center", gap: 14 }}>
        {game?.headerImage && <img width={115} alt="" src={game.headerImage} />}
        <span><strong>{e.name}</strong><br />{e.kind} · {e.description}</span>
        <small style={{ marginLeft: "auto" }}>{new Date(e.at).toLocaleDateString()}</small>
      </DialogButton>;
    })}
    {filtered.length > limit && <DialogButton onClick={() => more(limit + 40)}>Show more changes</DialogButton>}
  </Focusable>;
}
