import React, { useEffect, useMemo, useState } from "react";
import { call } from "@decky/api";
import { DialogButton, Focusable } from "@decky/ui";
import { openWebUrl, ownedSteamIds } from "./steamClient";
import { computeDealMetrics, formatPrice } from "./utils";
import type { WishlistGame } from "./types";

interface Entry { id: string; title: string; appIds: number[]; verified?: boolean; selected?: boolean }
interface Bundle {
  id: number; title: string; page: { name: string }; expiry?: string; url: string; note?: string;
  tiers: { price?: { amountInt: number; currency: string }; addon: boolean; games: Entry[] }[];
}

const labels = ["Most wishlisted", "Potential savings", "Lowest price", "Fewest owned", "Ending soon", "Most Verified"];
const style = { whiteSpace: "normal", textAlign: "left", padding: "10px 16px", minWidth: 0 } as const;
export function Bundles({ country, configured, games, game }: {
  country: string; configured: boolean; games: WishlistGame[]; game?: WishlistGame;
}) {
  const [owned] = useState(ownedSteamIds);
  const [data, set] = useState<Bundle[]>([]);
  const [offset, page] = useState(0);
  const [more, hasMore] = useState(false);
  const [error, failed] = useState(false);
  const [busy, loading] = useState(true);
  const [attempt, retry] = useState(0);
  const [sort, order] = useState(0);
  const [min, minimum] = useState(0);
  const [hide, hideOwned] = useState(false);
  const [steam, mapped] = useState(false);
  const [expanded, expand] = useState<number>();
  useEffect(() => {
    let active = true;
    if (!configured) return;
    loading(true);
    failed(false);
    void call<[string, number, number], Bundle[]>("get_bundles", country, game?.appId ?? 0, offset)
      .then(items => {
        if (!active) return;
        set(prev => offset ? [...prev, ...items] : items);
        hasMore(!game && items.length === 50);
      }).catch(() => active && failed(true)).finally(() => active && loading(false));
    return () => { active = false; };
  }, [configured, country, game?.appId, offset, attempt]);

  const rows = useMemo(() => {
    const wishlist = new Map(games.map(g => [g.appId, g]));
    const unique = new Map(data.map(b => [b.id, b]));
    return [...unique.values()].map(b => {
      const all = [...new Map(b.tiers.flatMap(t => t.games).map(g => [g.id, g])).values()];
      const wanted = (g: Entry) => g.appIds.some(id => wishlist.has(id));
      const have = (g: Entry) => g.appIds.some(id => owned.has(id));
      const matches = all.filter(wanted).length;
      const count = all.filter(have).length;
      const verified = all.filter(g => g.verified).length;
      const expiry = b.expiry ? Date.parse(b.expiry) : Infinity;
      const costs = b.tiers.filter(t => !t.addon && !!t.price && (!game || t.games.some(g => g.selected)));
      const price = Math.min(...costs.map(t => t.price!.amountInt));
      // A tier can be pick-and-mix. Never assume lower tiers are cumulative.
      const estimates = costs.filter(() => !/choose|build your own|pick |mix.and.match/i.test(b.title + " " + (b.note ?? ""))).map(t => {
        const quote = t.price!;
        const ids = new Set(t.games.filter(g => g.appIds.length === 1 && wanted(g) && !have(g)).map(g => g.appIds[0]));
        const value = [...ids].reduce((sum, id) => {
          const deal = computeDealMetrics(wishlist.get(id)!);
          return sum + (deal.currency === quote.currency ? deal.bestPriceCents ?? 0 : 0);
        }, 0);
        return { savings: value - quote.amountInt, currency: quote.currency };
      });
      const best = estimates.sort((a, b) => b.savings - a.savings)[0];
      const ranks = [-matches, -(best?.savings ?? 0), price, count, expiry, -verified];
      return { b, matches, count, verified, expiry, best, ranks, have, wanted, all };
    }).filter(r => r.expiry > Date.now() && r.matches >= min && (!hide || !r.count) &&
      (!steam || r.all.some(g => g.appIds.length))).sort((a, b) => a.ranks[sort] - b.ranks[sort]);
  }, [data, games, sort, min, hide, steam, game, owned]);
  const [fetchedOptions, setFetchedOptions] = useState<NonNullable<WishlistGame["steamOptions"]>>([]);
  useEffect(() => {
    setFetchedOptions([]);
    if (!game?.appId || game.steamOptions?.length) return;
    let active = true;
    void call<[number, string, string], { steamOptions?: WishlistGame["steamOptions"] }>(
      "get_game_profile", game.appId, country, "options"
    ).then(res => {
      if (active && Array.isArray(res?.steamOptions)) setFetchedOptions(res.steamOptions);
    }).catch(() => {});
    return () => { active = false; };
  }, [game?.appId, game?.steamOptions?.length, country]);
  const options = game?.steamOptions?.length ? game.steamOptions : fetchedOptions;
  return <Focusable flow-children="column" style={{ display: "grid", gap: 8, paddingBlock: 8 }}>
    {options.length > 0 && <strong>Steam purchase options</strong>}
    {options.map(o => <DialogButton key={String(o.bundle) + o.id} style={style}
      onClick={() => openWebUrl("https://store.steampowered.com/" + (o.bundle ? "bundle/" : "sub/") + o.id + "/")}>
      {o.name} · {o.bundle && !o.set ? "Complete the set · Check your price on Steam" :
        (o.bundle ? "Full set · " : "") + (o.price || "View on Steam")}
    </DialogButton>)}
    {!configured ? <p>Connect an IsThereAnyDeal API key in Settings → Services &amp; data to see active bundles.</p> : <>
      {!game && <Focusable flow-children="row" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <DialogButton style={style} onClick={() => order((sort + 1) % labels.length)}>{labels[sort]}</DialogButton>
        <DialogButton style={style} onClick={() => minimum((min + 1) % 4)}>{min ? min + "+ wanted" : "Any matches"}</DialogButton>
        <DialogButton style={style} onClick={() => hideOwned(!hide)}>{hide ? "Hide owned" : "Include owned"}</DialogButton>
        <DialogButton style={style} onClick={() => mapped(!steam)}>{steam ? "Steam listings" : "All platforms"}</DialogButton>
      </Focusable>}
      <small>ITAD bundles · Steam listings indicate a matching app. Check activation, tier and game choices at the store.</small>
      {rows.map(({ b, count, matches, verified, best, all, have, wanted }) => {
        const shown = expanded === b.id || !!game;
        return <Focusable key={b.id} flow-children="column" style={{ display: "grid", gap: 5 }}>
          <DialogButton style={style} onClick={() => game && /^https?:\/\//i.test(b.url) ? openWebUrl(b.url) : expand(shown ? undefined : b.id)}>
            <strong>{b.title}</strong> · {b.page.name} · {all.length} titles
            {b.expiry && " · Ends " + new Date(b.expiry).toLocaleDateString()}
            <br />{b.tiers.map(t => (t.addon ? "+" : "") + (t.price ? formatPrice(t.price.amountInt, t.price.currency) : "See store")).join(" / ")}
            {!game && <> · {matches} wishlisted · {count} owned · {verified} Verified
              {best?.savings > 0 && " · Up to " + formatPrice(best.savings, best.currency) + " potential savings"}</>}
          </DialogButton>
          {shown && <>
            {b.note && <small>{b.note}</small>}
            {b.tiers.map((t, i) => <div key={i} style={{ lineHeight: 1.5, padding: 8 }}>
              <strong>{t.addon ? "Add-on" : "Tier " + (i + 1)} · {t.price ? formatPrice(t.price.amountInt, t.price.currency) : "See store"}</strong>
              <br />{t.games.map(g => (have(g) ? "✓ " : wanted(g) || g.selected ? "♥ " : "") + g.title).join(" · ")}
            </div>)}
            {/^https?:\/\//i.test(b.url) && <DialogButton onClick={() => openWebUrl(b.url)}>Open bundle at {b.page.name}</DialogButton>}
          </>}
        </Focusable>;
      })}
      {busy ? <p>Checking active bundles…</p> : error ? <DialogButton onClick={() => retry(attempt + 1)}>Bundle lookup failed · Retry</DialogButton>
        : <>{!rows.length && <p>No matching active bundles.</p>}
        {more && <DialogButton onClick={() => page(offset + 50)}>Load more bundles</DialogButton>}</>}
    </>}
  </Focusable>;
}
