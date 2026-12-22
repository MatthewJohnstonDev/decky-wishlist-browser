import React, { useEffect, useState } from "react";
import { focusGamepadElement } from "./gamepadFocus";
import { call } from "@decky/api";
import { DialogBody, DialogButton, DialogHeader, Focusable, ModalRoot, TextField } from "@decky/ui";
import { ownedSteamIds, detectCurrentSteamId } from "./steamClient";
import { computeDealMetrics, formatPrice, isUnreleasedGame } from "./utils";
import type { WishlistGame } from "./types";

export interface SearchReturn {
  dlc: boolean;
  upcoming: boolean;
  appId: number;
  results: WishlistGame[];
}

interface Props {
  restore?: SearchReturn;
  initial: string;
  country: string;
  games: WishlistGame[];
  open: (g: WishlistGame, query: string, context: SearchReturn) => void;
  add?: (g: WishlistGame) => Promise<boolean>;
  closeModal?: () => void;
}
function recent(key: string): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(data)) return data.filter(q => typeof q === "string").slice(0, 5);
  } catch { /* Browser storage can be unavailable. */ }
  return [];
}
// An outline leaves Steam’s own focus colours alone.
const toggle = (active: boolean) => ({ ...button, boxShadow: active ? "inset 0 0 0 2px #66c0f4" : undefined });
const button = { minWidth: 0, width: "auto", padding: "8px 10px", fontSize: 14, whiteSpace: "normal" } as const;
export function StoreSearch({ initial, restore, country, games, open, add, closeModal }: Props) {
  const [account] = useState(detectCurrentSteamId);
  const key = "dwb:search:" + account;
  const [history, save] = useState(() => recent(key));
  const [term, type] = useState(initial);
  const [query, submit] = useState(initial);
  const [retry, attempt] = useState(0);
  const [results, set] = useState<WishlistGame[]>(restore?.results ?? []);
  const target = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!restore) return;
    const frame = window.requestAnimationFrame(() => {
      if (!target.current) return;
      focusGamepadElement(null, target.current);
      target.current.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [restore]);
  const [suggestions, suggest] = useState<string[]>([]);
  const [message, status] = useState("");
  const [dlc, include] = useState(restore?.dlc ?? false);
  const [upcoming, future] = useState(restore?.upcoming ?? true);
  const [wanted, mark] = useState(() => new Set(games.map(g => g.appId)));
  const [owned] = useState(ownedSteamIds);
  const [pending, busy] = useState(0);
  function search(s: string) {
    if (!s.trim()) return;
    type(s.trim());
    submit(s.trim());
    attempt(n => n + 1);
  }
  useEffect(() => {
    suggest([]);
    if (term.trim().length < 2 || term.trim() === query) return;
    let live = true;
    const timer = setTimeout(() => {
      void call<[string, string, boolean], string[]>("search_store", term, country, true)
        .then(rows => { if (live) suggest(rows); }).catch(() => {});
    }, 500);
    return () => { live = false; clearTimeout(timer); };
  }, [term, query, country]);
  useEffect(() => {
    if (!query || (restore && !retry)) return;
    try {
      if (account && account === detectCurrentSteamId()) {
        const next = [query, ...recent(key).filter(q => q !== query)].slice(0, 5);
        localStorage.setItem(key, JSON.stringify(next));
        save(next);
      }
    } catch { /* Session-only search. */ }
    let live = true;
    set([]);
    status("Searching Steam…");
    void call<[string, string], WishlistGame[]>("search_store", query, country).then(rows => {
      if (!live) return;
      set(rows);
      status(rows.length ? "" : "No Steam matches");
    }).catch(() => { if (live) status("Steam unavailable. Select Search to retry."); });
    return () => { live = false; };
  }, [query, country, retry, restore]);
  const submitted = !!query && term.trim() === query;
  const visible = submitted ? results.filter(g => (dlc || !g.isDlc) && (upcoming || !isUnreleasedGame(g))) : [];
  return <ModalRoot closeModal={closeModal} onCancel={closeModal}>
    <DialogHeader>Steam Store · {country}</DialogHeader>
    <DialogBody><Focusable flow-children="column" style={{ display: "grid", gap: 8, maxHeight: "68vh", overflowY: "auto" }}>
      <TextField value={term} placeholder="Find a game" bShowClearAction focusOnMount={!initial} onChange={e => type(e.target.value)} />
      <Focusable flow-children="row" style={{ display: "flex", gap: 6 }}>
        <DialogButton style={button} onClick={() => search(term)}>Search</DialogButton>
        <DialogButton style={toggle(dlc)} aria-pressed={dlc} onClick={() => include(!dlc)}>DLC · {dlc ? "On" : "Off"}</DialogButton>
        <DialogButton style={toggle(upcoming)} aria-pressed={upcoming} onClick={() => future(!upcoming)}>Upcoming · {upcoming ? "On" : "Off"}</DialogButton>
      </Focusable>
      {!term && !!history.length && <small>Recent searches</small>}
      {(!term ? history : suggestions).map((s, i) => <DialogButton key={i} style={button} onClick={() => search(s)}>{s}</DialogButton>)}
      {submitted && (message || (results.length > 0 && !visible.length && "Matches hidden by filters"))}
      {visible.length > 0 && <small>{visible.length} {visible.length === 1 ? "result" : "results"}
        {restore && !retry && " · Search restored"}</small>}
      {visible.map(g => {
        const returning = !retry && restore?.appId === g.appId;
        const deal = computeDealMetrics(g);
        const state = owned.has(g.appId) ? "Owned" : wanted.has(g.appId) ? "Wishlisted" : "";
        return <Focusable flow-children="row" key={g.appId} style={{ display: "flex", gap: 6 }}>
          <DialogButton ref={returning ? target : undefined} preferredFocus={returning}
            style={{ ...button, display: "flex", gap: 10, alignItems: "center", textAlign: "left", flex: 1 }}
            onClick={() => { closeModal?.(); open(g, query, { dlc, upcoming, appId: g.appId, results }); }}>
            {g.headerImage && <img width="95" src={g.headerImage} alt="" />}
            <span>{g.name}<br /><small>{[state, g.isDlc && "DLC", isUnreleasedGame(g) && "Upcoming",
              g.deckCategory === 3 && "Verified", formatPrice(deal.bestPriceCents, deal.currency)].filter(Boolean).join(" · ")}</small></span>
          </DialogButton>
          {add && !state && <DialogButton style={button} disabled={!!pending} onClick={async () => {
            busy(g.appId);
            try { if (await add(g)) mark(new Set([...wanted, g.appId])); } finally { busy(0); }
          }}>{pending === g.appId ? "…" : "+ Wishlist"}</DialogButton>}
        </Focusable>;
      })}
    </Focusable></DialogBody>
  </ModalRoot>;
}
