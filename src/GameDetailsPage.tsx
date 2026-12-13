import { focusGamepadElement } from "./gamepadFocus";
import { PriceAlertsModal } from "./PriceAlertsModal";
import { useDetailArt } from "./detailArt";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import { DialogButton, DialogButtonPrimary, Focusable, GamepadButton, showModal } from "@decky/ui";
import { FaChevronLeft, FaChevronRight, FaSteam, FaStore, FaArrowLeft, FaUsers } from "react-icons/fa";
import { SiEa, SiEpicgames, SiGogdotcom, SiHumblebundle, SiItchdotio, SiUbisoft } from "react-icons/si";
import { ActionMenu } from "./GameCard";
import { GameOverview, type Profile } from "./GameOverview";
import { DetailCache, useDetailData } from "./detailCache";
import { HeaderPrice, PriceInsights, usePriceHistory } from "./PriceInsights";
import { fetchHltb, fetchMetacritic, type Metacritic } from "./metadata";
import type { GameDealsResponse, HltbData, WishlistGame } from "./types";
import { fetchAppFamilyCopyCount, openSteamStorePage, openWebUrl } from "./steamClient";
import { countdown, detailOffers, formatCalendarDate, formatPrice,
  formatReviewCount, getMetacriticColor, getReviewColor, type StoreOffer } from "./utils";
import { horizontalTarget, revealControl, verticalTarget } from "./detailNavigation";
import { DETAIL_CSS } from "./detailStyles";

const tabs = ["All Deals", "Price History"] as const;
const sorts = ["Cheapest first", "Biggest discount", "Ending soon"] as const;

function useGameStrip(index: number, total: number) {
  const track = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(3);
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();
  const restoreTitle = useRef(false);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
  }, []);
  const show = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(true);
    timer.current = window.setTimeout(() => {
      const nav = track.current?.closest(".dwb-detail-nav");
      restoreTitle.current = !!nav?.querySelector(".gpfocus, :focus");
      hide();
    }, 1500);
  }, [hide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    const row = track.current;
    if (!row || !open) return;
    const measure = () => {
      const width = row.clientWidth;
      if (!width) return;
      // Leave a half tile at either edge and an odd number of whole tiles.
      const em = parseFloat(window.getComputedStyle(row).fontSize);
      setCapacity(Math.max(1, 2 * Math.round(width / (13 * em)) - 1));
    };
    measure();
    const observer = new window.ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [open]);

  const count = total <= capacity + 1 ? total : capacity;
  const start = Math.max(0, Math.min(index - Math.floor(count / 2), total - count));
  const end = start + count;
  const left = start > 0;
  const right = end < total;
  const edges = Number(left) + Number(right);
  const geometry = {
    "--tiles": count + edges / 2,
    "--gaps": count + edges - 1,
    "--peek": left ? .5 : 0,
    "--tile-limit": edges ? "100%" : "6.5em",
  } as React.CSSProperties;
  const slot = (pos: number) => ({ "--slot": pos - start } as React.CSSProperties);
  // Keep one non-interactive tile beyond each edge to slide into view.
  return { track, open, show, hide, restoreTitle, geometry, slot, start, end, first: Math.max(0, start - 2) };
}

function ShopIcon({ shop }: { shop: string }) {
  const Icon = /humble/i.test(shop) ? SiHumblebundle : /^gog/i.test(shop) ? SiGogdotcom :
    /^epic/i.test(shop) ? SiEpicgames : /^ubisoft/i.test(shop) ? SiUbisoft :
    /^itch/i.test(shop) ? SiItchdotio : /^ea\b/i.test(shop) ? SiEa : shop === "Steam" ? FaSteam : FaStore;
  return <Icon size="1.15em" />;
}

async function copyVoucher(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toaster.toast({ title: "Voucher copied", body: code });
  } catch {
    toaster.toast({ title: "Clipboard unavailable", body: "Voucher code: " + code });
  }
}

function useDetailPreference(key: string) {
  const [enabled, setEnabled] = useState(() => {
    try { return window.localStorage.getItem(key) !== "false"; }
    catch { return true; }
  });
  const toggle = useCallback(() => {
    setEnabled(!enabled);
    try { window.localStorage.setItem(key, String(!enabled)); }
    catch { toaster.toast({ title: "Details settings", body: "Preference only saved for this session." }); }
  }, [enabled, key]);
  return [enabled, toggle] as const;
}

interface GameDetailsPageProps {
  game: WishlistGame;
  games?: WishlistGame[];
  onReturn: (appId: number) => void;
  onAdd?: (game: WishlistGame) => void;
  onIgnore?: (game: WishlistGame) => void;
  onSimilar?: (game: WishlistGame) => void;
  onCollections?: (game: WishlistGame) => void;
  country: string;
  familyName?: string;
  onHltbLoaded?: (appId: number, hltb: HltbData) => void;
  onMetacriticLoaded?: (appId: number, mc: Metacritic) => void;
  onRequestRemoveFromWishlist?: (game: WishlistGame) => void;
  onLeave: () => void;
}

export const GameDetailsPage: React.FC<GameDetailsPageProps> = ({
  game: initial, games, onReturn, onAdd, onIgnore, onCollections, onSimilar,
  country,
  familyName,
  onHltbLoaded,
  onMetacriticLoaded,
  onRequestRemoveFromWishlist,
  onLeave,
}) => {
  const [sequence] = useState(() => games?.some(g => g.appId === initial.appId) ? games : [initial]);
  const [index, setIndex] = useState(() => sequence.findIndex(g => g.appId === initial.appId));
  const game = sequence[index];
  const [tabIndex, setTabIndex] = useState(0);
  const tab = tabs[tabIndex];
  const [sort, setSort] = useState(0);
  const [cinema, setCinema] = useState(false);
  const toggleCinema = useCallback(() => setCinema(v => !v), []);
  const [autoplay, toggleAutoplay] = useDetailPreference("dwb-muted-autoplay");
  const [logos, toggleLogos] = useDetailPreference("dwb-detail-logos");
  const { scenes, logo } = useDetailArt(game, logos);
  const [sound, toggleSound] = useDetailPreference("dwb-trailer-sound");
  const strip = useGameStrip(index, sequence.length);
  const panel = useRef<HTMLDivElement>(null);
  const [profiles] = useState(() => new DetailCache<Profile>(96, 120_000));
  const [deals] = useState(() => new DetailCache<GameDealsResponse>(24, 60_000, r => !r.itadError));
  const [family] = useState(() => new DetailCache<number>(48, 120_000));
  const [times] = useState(() => new DetailCache<HltbData>(48, 120_000, r => r.status !== "error"));
  const [ratings] = useState(() => new DetailCache<Metacritic>(48, 120_000, r => r.loaded));
  const { appId, name, isComingSoon } = game;
  // Join card lookups immediately on entry. While paging, skip secondary
  // requests for titles passed over in quick succession.
  const delay = appId === initial.appId ? 0 : 150;
  const getCopies = useCallback(() => fetchAppFamilyCopyCount(appId), [appId]);
  const copies = useDetailData(family, String(appId), getCopies, delay);
  const familyCopies = Math.max(game.familyCopies ?? 0, copies ?? 0);
  const getTimes = useCallback(async () => (await fetchHltb([{ appId, name }]))[appId], [appId, name]);
  const getRating = useCallback(async () => (await fetchMetacritic([{ appId, name }]))[appId], [appId, name]);
  const timesResult = useDetailData(times,
    !isComingSoon && name && (!game.hltb || game.hltb.stale) ? String(appId) : null, getTimes, delay);
  const rating = useDetailData(ratings, !isComingSoon && !game.metacriticLoaded ? String(appId) : null,
    getRating, delay);
  const hltb = timesResult ?? game.hltb;
  const mcScore = rating?.loaded ? rating.score : game.metacriticScore;
  const mcUrl = rating?.url || game.metacriticUrl;
  useEffect(() => {
    if (timesResult) onHltbLoaded?.(appId, timesResult);
  }, [appId, timesResult, onHltbLoaded]);
  useEffect(() => {
    if (rating?.loaded) onMetacriticLoaded?.(appId, rating);
  }, [appId, rating, onMetacriticLoaded]);

  const getOffers = useCallback(() => call<[number, string, string, boolean], GameDealsResponse>(
    "get_game_deals", appId, country, name, false
  ), [appId, country, name]);
  const dealsResp = useDetailData(deals, country + ":" + appId, getOffers, tab === "All Deals" ? delay : 0);
  const loading = dealsResp === undefined;

  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 60000);
    return () => clearInterval(timer);
  }, []);

  const { snapshot, rows, metrics } = useMemo(() => detailOffers(game, dealsResp ?? null, now),
    [game, dealsResp, now]);
  const best = rows[0];
  const id = dealsResp?.itadId ?? game.itad?.itadId ?? game.itadId;
  const itadUrl = dealsResp?.itadUrl || game.itad?.itadUrl || `https://isthereanydeal.com/steam/app/${game.appId}/`;
  const offers = useMemo(() => {
    if (tab !== "All Deals") return [];
    const items = rows.map((offer, i) => ({ offer, key: offer.shop + ":" + i }));
    if (sort === 1) items.sort((a, b) => b.offer.cut - a.offer.cut);
    if (sort === 2) items.sort((a, b) => (a.offer.expiry ?? Infinity) - (b.offer.expiry ?? Infinity));
    return items;
  }, [rows, sort, tab]);
  const money = (price: number) => formatPrice(price, metrics.currency);
  const release = formatCalendarDate(game.releaseDate, game.releaseText);
  const prices = { game: snapshot, listing: game, tab, best, now, id, country, configured: dealsResp?.itadConfigured, loading };
  const history = usePriceHistory(prices);
  const close = () => onReturn(game.appId);
  const back = () => cinema ? setCinema(false) : close();
  const visit = (offer?: StoreOffer) => {
    if (!offer || offer.steam) {
      close();
      openSteamStorePage(game.appId);
    } else if (offer.url) {
      close();
      openWebUrl(offer.url);
    }
  };
  const actions = () => {
    const list: [string, () => void][] = [];
    const leave = (run: () => void) => () => { onLeave(); run(); };
    if (onAdd) list.push(["Add to Wishlist", leave(() => onAdd(game))]);
    list.push(["Price alert…", () => showModal(<PriceAlertsModal game={snapshot} />)]);
    list.push([autoplay ? "Turn off trailer autoplay" : "Turn on trailer autoplay", toggleAutoplay]);
    list.push([sound ? "Turn off trailer sound" : "Turn on trailer sound", toggleSound]);
    list.push([logos ? "Use text titles" : "Use game logos", toggleLogos]);
    if (onSimilar) list.push(["Find similar games", leave(() => onSimilar(game))]);
    if (onCollections) list.push(["Manage collections…", leave(() => onCollections(game))]);
    list.push(["Open IsThereAnyDeal", () => { close(); openWebUrl(itadUrl); }]);
    if (mcUrl) list.push(["Open Metacritic", () => { close(); openWebUrl(mcUrl); }]);
    for (const code of new Set(rows.map(r => r.voucher))) {
      if (code) list.push(["Copy voucher · " + code, () => void copyVoucher(code)]);
    }
    if (onIgnore) list.push(["Ignore…", leave(() => onIgnore(game))]);
    if (onRequestRemoveFromWishlist) list.push(["Remove from Wishlist…", leave(() => onRequestRemoveFromWishlist(game))]);
    showModal(<ActionMenu title={game.name} actions={list} />);
  };
  const moveFocus = (source: EventTarget | null, step: -1 | 1, horizontal = false) => {
    if (!horizontal && step === 1) strip.hide();
    const root = panel.current;
    if (!root) return false;
    const inStrip = (source as Element | null)?.closest?.(".dwb-detail-nav");
    if (horizontal && inStrip && strip.open) strip.show();
    const target = (horizontal ? horizontalTarget : verticalTarget)(root, source, step);
    if (!target) return false;
    if (!target.matches(".gpfocus, .dwb-highlight, :focus") && !focusGamepadElement(null, target)) return false;
    revealControl(root, target);
    return true;
  };

  // Closing the strip must not undo a move down into the overview.
  const wasOpen = useRef(false);
  const [tabRequest, setTabRequest] = useState(0);
  const lastRequest = useRef(0);
  useLayoutEffect(() => {
    const pricing = lastRequest.current !== tabRequest;
    lastRequest.current = tabRequest;
    const closing = wasOpen.current && !strip.open;
    wasOpen.current = strip.open;
    const restore = strip.restoreTitle.current;
    strip.restoreTitle.current = false;
    const root = panel.current;
    if (!root || (closing && !restore && !pricing)) return;
    const target = root.querySelector<HTMLElement>(pricing
      ? ".dwb-detail-tabs .is-selected" : strip.open ? ".dwb-hero[aria-current=true]" : ".dwb-strip-hint");
    if (!pricing) {
      root.scrollTop = 0;
      const content = root.querySelector<HTMLElement>(".dwb-details-content");
      if (content) content.scrollTop = 0;
    }
    if (!target) return;
    const frame = window.requestAnimationFrame(() => {
      if (!target.matches(".gpfocus, .dwb-highlight, :focus")) focusGamepadElement(null, target);
      revealControl(root, target, pricing);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [index, tabRequest, strip.open]);

  const selectTab = (i: number) => {
    strip.hide();
    setTabIndex(i);
    setTabRequest(n => n + 1);
  };
  const switchTab = (step: number) => selectTab((tabIndex + step + tabs.length) % tabs.length);
  const move = (step: number) => {
    if (sequence.length > 1) strip.show();
    const next = sequence[index + step];
    if (!next || !step) return;
    setIndex(index + step);
    setCinema(false);
  };

  return (
    <main className={cinema ? "dwb-detail-page dwb-cinema" : "dwb-detail-page"} aria-label="Deals & Details">
      <style>{DETAIL_CSS}</style>
      <div className="dwb-backdrop" aria-hidden="true">
        {scenes.map(src => <img key={src} crossOrigin="anonymous" src={src} alt="" />)}
      </div>
      <Focusable ref={panel} className="dwb-details" flow-children="column" data-dcc-ignore="true"
        onCancelActionDescription={cinema ? "Exit fullscreen" : "Back"}
        onCancelButton={event => {
          event.stopPropagation();
          event.preventDefault();
          back();
        }}
        onKeyDown={event => {
          const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
          if ((horizontal || event.key === "ArrowUp" || event.key === "ArrowDown") &&
              moveFocus(event.target, event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1, horizontal)) {
            event.preventDefault();
            event.stopPropagation();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            event.preventDefault();
            back();
          }
        }}
        onMenuActionDescription="Game actions" onMenuButton={actions}
        onButtonDown={event => {
          const { button, is_repeat } = event.detail;
          const horizontal = button === GamepadButton.DIR_LEFT || button === GamepadButton.DIR_RIGHT;
          if (horizontal || button === GamepadButton.DIR_UP || button === GamepadButton.DIR_DOWN) {
            const step = button === GamepadButton.DIR_UP || button === GamepadButton.DIR_LEFT ? -1 : 1;
            if (moveFocus(event.target, step, horizontal)) {
              event.preventDefault();
              event.stopPropagation();
            }
            return;
          }
          const { BUMPER_LEFT, BUMPER_RIGHT, TRIGGER_LEFT, TRIGGER_RIGHT } = GamepadButton;
          if (![BUMPER_LEFT, BUMPER_RIGHT, TRIGGER_LEFT, TRIGGER_RIGHT].includes(button)) return;
          event.stopPropagation();
          event.preventDefault();
          if (is_repeat) return;
          setCinema(false);
          if (button === TRIGGER_LEFT || button === TRIGGER_RIGHT) move(button === TRIGGER_LEFT ? -1 : 1);
          else switchTab(button === BUMPER_LEFT ? -1 : 1);
        }}>
        <div className="dwb-detail-layout">
          <div className="dwb-header-frame">
            <div className="dwb-detail-info">
              <Focusable flow-children="row" className="dwb-detail-nav">
                <Focusable className="dwb-strip-hint" role="button" preferredFocus={!strip.open} data-expanded={strip.open}
                  onActivate={sequence.length > 1 ? strip.show : undefined}
                  onOKActionDescription={sequence.length > 1 ? "Browse games" : undefined}
                  onClick={sequence.length > 1 ? strip.show : undefined}
                  aria-label={game.name}>
                  {sequence.length > 1 && <kbd>LT</kbd>}
                  <div key={game.appId} className="dwb-detail-name" title={game.name}>{logo ? <img src={logo} crossOrigin="anonymous" alt={game.name} /> : game.name}</div>
                  {sequence.length > 1 && <kbd>RT</kbd>}
                </Focusable>
                <div className="dwb-strip" data-open={strip.open}
                  onPointerMove={strip.show}
                  onFocusCapture={event => {
                    if (!event.target.matches("[aria-current=true]")) strip.show();
                  }}>
                  <DialogButton onClick={close}><FaArrowLeft /> Back</DialogButton>
                  <DialogButton aria-label="Previous game" disabled={!index} onClick={() => move(-1)}><FaChevronLeft /> LT</DialogButton>
                  <div ref={strip.track} className="dwb-strip-track" style={strip.geometry}>
                    {sequence.slice(strip.first, strip.end + 2).map((item, offset) => {
                      const pos = strip.first + offset;
                      const buffer = pos < strip.start - 1 || pos > strip.end;
                      const art = <img title={item.name} data-dcc-ignore="true" src={item.headerImage} alt={buffer ? "" : item.name} />;
                      return <div className="dwb-strip-tile" key={item.appId} style={strip.slot(pos)}>
                        {buffer ? art : <DialogButton className="dwb-hero" aria-label={item.name}
                          data-edge={pos < strip.start ? "left" : pos >= strip.end ? "right" : undefined}
                          aria-current={pos === index} preferredFocus={strip.open && pos === index}
                          onClick={() => move(pos - index)}>{art}</DialogButton>}
                      </div>;
                    })}
                    <div className="dwb-strip-selection" aria-hidden="true" style={strip.slot(index)} />
                  </div>
                  <DialogButton aria-label="Next game" disabled={index === sequence.length - 1} onClick={() => move(1)}>RT <FaChevronRight /></DialogButton>
                  <span style={{ minWidth: (2 * String(sequence.length).length + 3) + "ch" }}>{index + 1} / {sequence.length}</span>
                </div>
              </Focusable>
              <HeaderPrice key={game.appId} {...prices} history={history} />
              <Focusable flow-children="row" className="dwb-detail-actions">
                {best && !best.steam && best.url &&
                  <DialogButtonPrimary aria-label={"Open " + best.shop} onOKActionDescription={"Open " + best.shop} onClick={() => visit(best)}>
                    <ShopIcon shop={best.shop} /><span title={best.shop}>{best.shop}</span>
                  </DialogButtonPrimary>}
                <DialogButton aria-label="Steam Store" onOKActionDescription="Open Steam Store" onClick={() => visit()}><FaSteam /><span>Steam Store</span></DialogButton>
              </Focusable>
            </div>
          </div>
          <div className="dwb-detail-pane">
            <Focusable className="dwb-details-content" flow-children="column">
              <GameOverview key={country + ":" + game.appId} game={game} country={country}
                profiles={profiles} nextId={sequence[index + 1]?.appId} previousId={sequence[index - 1]?.appId}
                hltb={hltb} cinema={cinema} toggleCinema={toggleCinema} autoplay={autoplay} sound={sound} toggleSound={toggleSound}
                release={release}
                facts={<>
                  <div className="dwb-detail-badges">
                    {game.reviewPercent != null && <span className="dwb-sentiment" style={{ color: getReviewColor(game.reviewPercent) }}>
                      {game.reviewPercent}% positive ({formatReviewCount(game.reviewCount)})
                    </span>}
                    {mcScore != null && <span style={{ color: getMetacriticColor(mcScore) }}>Metacritic {mcScore}</span>}
                    {game.isEarlyAccess && <span>Early Access</span>}
                  </div>
                  {!!game.ownedOn?.length && <div className="dwb-in-family">Owned on {game.ownedOn.join(" · ")}</div>}
                  {!!game.otherEditions?.length && <div className="dwb-in-family">Other edition on {game.otherEditions.join(" · ")}</div>}
                  {familyCopies > 0 && <div className="dwb-in-family"><FaUsers /> Available in {familyName || "Steam Family"} · {familyCopies} {familyCopies === 1 ? "copy" : "copies"}</div>}
                </>} />
              <Focusable className="dwb-detail-tabs" flow-children="row">
                <DialogButton aria-label="Previous tab" onClick={() => switchTab(-1)}>LB</DialogButton>
                {tabs.map((label, i) => (
                  <Focusable key={label} focusClassName="dwb-highlight"
                    className={i === tabIndex ? "dwb-detail-tab is-selected" : "dwb-detail-tab"}
                    onActivate={() => selectTab(i)} onClick={() => selectTab(i)}>
                    {label}
                  </Focusable>
                ))}
                <DialogButton aria-label="Next tab" onClick={() => switchTab(1)}>RB</DialogButton>
              </Focusable>
              <div className="dwb-price-panel">
                <PriceInsights key={game.appId} {...prices} history={history} />

                {tab === "All Deals" && <>
                  <div className="dwb-deal-sort">
                    <span>{loading ? "Checking offers…" : dealsResp?.itadError ||
                      (dealsResp?.itadConfigured === false ? "Add an ITAD key for other retailers." :
                        !dealsResp ? "Couldn’t refresh offers. Showing available prices." : "Prices include applicable vouchers.")}</span>
                    <DialogButton onClick={() => setSort((sort + 1) % sorts.length)}>↻ {sorts[sort]}</DialogButton>
                  </div>
                  <div className="dwb-retail-row dwb-kicker">
                    <span>Store</span><span>Platform</span><span>Discount</span><span>Price</span><span>Ends in</span>
                  </div>
                  {offers.length === 0 && !loading && <p>No matching offers available.</p>}
                  {offers.map(({ offer, key }) => (
                    <Focusable key={key} flow-children="row" className="dwb-retail-row"
                      focusClassName="dwb-highlight" onActivate={() => visit(offer)} onClick={() => visit(offer)}
                      onOKActionDescription={offer.steam || offer.url ? "Open store" : undefined}
                      onSecondaryActionDescription={offer.voucher ? "Copy voucher" : undefined}
                      onSecondaryButton={offer.voucher ? () => void copyVoucher(offer.voucher!) : undefined}>
                      <span className="dwb-store"><ShopIcon shop={offer.shop} /><span title={offer.shop}>{offer.shop}</span>
                        {offer === best && <b className="dwb-cheapest">Best</b>}
                        {!offer.steam && !offer.url && <small>No link</small>}
                      </span>
                      <span className="dwb-platform">{offer.platform}{offer.voucher && <small>Code · {offer.voucher}</small>}</span>
                      <span>{offer.cut ? "−" + offer.cut + "%" : "—"}</span>
                      <span><b>{money(offer.price)}</b>
                        {metrics.steamCents != null && offer.price < metrics.steamCents &&
                          <small>Save {money(metrics.steamCents - offer.price)}</small>}
                      </span>
                      <span className="dwb-ends">{countdown(offer.expiry, now).replace("Ends in ", "") || "—"}</span>
                    </Focusable>
                  ))}
                </>}
              </div>
            </Focusable>
          </div>
        </div>
      </Focusable>
    </main>
  );
};
