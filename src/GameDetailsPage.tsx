import { Bundles } from "./Bundles";
import { focusGamepadElement } from "./gamepadFocus";
import { openWaitlistGame } from "./Waitlist";
import { useDetailArt } from "./detailArt";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import { DialogButton, Focusable, GamepadButton, showModal } from "@decky/ui";
import { FaSteam, FaStore, FaUsers } from "react-icons/fa";
import { SiEa, SiEpicgames, SiGogdotcom, SiHumblebundle, SiItchdotio, SiUbisoft } from "react-icons/si";
import { ActionMenu, type ActionMenuItem } from "./GameCard";
import { GameOverview, type MediaControls, type Profile } from "./GameOverview";
import {
  MetacriticReviewsPanel,
  SteamReviewsPanel,
  type MetacriticReviewsResponse,
  type SteamReviewsResponse,
} from "./GameReviews";
import { DetailCache, useDetailData } from "./detailCache";
import { HeaderPrice, PriceInsights, usePriceHistory } from "./PriceInsights";
import { fetchHltb, fetchMetacritic, type Metacritic } from "./metadata";
import type { GameDealsResponse, HltbData, WishlistGame } from "./types";
import { fetchAppFamilyCopyCount, openSteamStorePage, openWebUrl } from "./steamClient";
import { countdown, detailOffers, formatCalendarDate, formatPrice,
  formatReviewCount, getMetacriticColor, getReviewColor, type StoreOffer } from "./utils";
import { horizontalTarget, isInDetailTabs, revealControl, scrollLongControl, verticalTarget } from "./detailNavigation";
import { DETAIL_CSS } from "./detailStyles";

const tabs = ["All Deals", "Price History", "Bundles", "Steam Reviews", "Metacritic"] as const;
const sorts = ["Cheapest first", "Biggest discount", "Ending soon"] as const;
const CAPSULE_RATIO = 231 / 87;

function useGameStrip(index: number, total: number) {
  const track = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 420, tile: 100, gap: 8 });
  useLayoutEffect(() => {
    const row = track.current;
    if (!row) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = row;
      if (!width || !height) return;
      const gap = Math.min(parseFloat(window.getComputedStyle(row).fontSize) * .5, width / 20);
      const count = Math.min(total, 3);
      const tile = Math.min(height * CAPSULE_RATIO, (width - (count - 1) * gap) / count);
      setSize({ width, tile, gap });
    };
    measure();
    const observer = new window.ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [total]);

  // Keep the capsule size fixed. Only the strip offset changes at either end.
  const { width, tile, gap } = size;
  const pitch = tile + gap;
  const span = total * pitch - gap;
  const offset = span <= width ? (span - width) / 2 :
    Math.min(span - width, Math.max(0, index * pitch - (width - tile) / 2));
  const start = Math.max(0, Math.ceil(offset / pitch - 1e-6));
  const end = Math.min(total, Math.floor((offset + width + gap) / pitch + 1e-6));
  // Keep tiles separated even when Steam themes disable transforms.
  const slot = (pos: number) => ({ left: pos * pitch - offset, width: tile, height: tile / CAPSULE_RATIO });
  // Only let a partial neighbour take focus when some artwork is visible.
  const buffer = (pos: number) => pos * pitch + tile <= offset + 1 || pos * pitch >= offset + width - 1;
  return { track, slot, start, end, buffer, first: Math.max(0, start - 2) };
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
  readOnly?: boolean;
  game: WishlistGame;
  games?: WishlistGame[];
  returnSection: string;
  returnTab?: string;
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
  game: initial, readOnly, games, returnSection, returnTab, onReturn, onAdd, onIgnore, onCollections, onSimilar,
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
  const { scenes } = useDetailArt(game);
  const [sound, toggleSound] = useDetailPreference("dwb-trailer-sound");
  const backLabel = "Back to " + returnSection + (returnTab ? " · " + returnTab : "");
  const strip = useGameStrip(index, sequence.length);
  const media = useRef<MediaControls>(null);
  const [playAction, setPlayAction] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const [profiles] = useState(() => new DetailCache<Profile>(96, 120_000));
  const [deals] = useState(() => new DetailCache<GameDealsResponse>(24, 60_000, r => !r.itadError));
  const [family] = useState(() => new DetailCache<number>(48, 120_000));
  const [times] = useState(() => new DetailCache<HltbData>(48, 120_000, r => r.status !== "error"));
  const [ratings] = useState(() => new DetailCache<Metacritic>(48, 120_000, r => r.loaded));
  const [steamReviews] = useState(() => new DetailCache<SteamReviewsResponse>(32, 180_000, r => r.status === "ok"));
  const [mcReviews] = useState(() => new DetailCache<MetacriticReviewsResponse>(32, 300_000, r => r.status !== "error"));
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
    if (sort === 1) items.sort((a, b) => b.offer.cut - a.offer.cut || a.offer.price - b.offer.price);
    if (sort === 2) {
      items.sort(
        (a, b) =>
          (a.offer.expiry ?? Number.MAX_SAFE_INTEGER) - (b.offer.expiry ?? Number.MAX_SAFE_INTEGER) ||
          a.offer.price - b.offer.price
      );
    }
    return items;
  }, [rows, sort, tab]);
  const money = (price: number) => formatPrice(price, metrics.currency);
  const steamPrice = metrics.steamCents != null ? money(metrics.steamCents)
    : game.isComingSoon ? "Price TBA" : loading ? "…" : "";
  const retailer = rows.find(offer => !offer.steam);
  const steamDiscounted = snapshot.discountPct > 0;
  const steamCheapest = metrics.steamCents != null && (!retailer || metrics.steamCents <= retailer.price);
  const steamWins = metrics.steamCents != null &&
    ((!!retailer && metrics.steamCents < retailer.price) || (steamDiscounted && steamCheapest));
  const retailerWins = !!retailer && metrics.steamCents != null && retailer.price < metrics.steamCents;
  const overviewFacts = useMemo(() => (
    <>
      <div className="dwb-detail-badges">
        {game.reviewPercent != null && <span className="dwb-steam-score"
          title={game.reviewPercent + "% positive on Steam" + (game.reviewCount ? " · " + game.reviewCount.toLocaleString() + " reviews" : "")}>
          <FaSteam aria-label="Steam" />
          <strong style={{ color: getReviewColor(game.reviewPercent) }}>{game.reviewPercent}%</strong>
          <span>positive</span>
          {game.reviewCount > 0 && <small>{formatReviewCount(game.reviewCount)}<span> reviews</span></small>}
        </span>}
        {mcScore != null && <span className="dwb-meta-score">
          <strong style={{ backgroundColor: getMetacriticColor(mcScore) }}>{mcScore}</strong>Metacritic
        </span>}
        {game.isEarlyAccess && <span className="dwb-early-access">Early Access</span>}
      </div>
      {!!game.ownedOn?.length && <div className="dwb-in-family">Owned on {game.ownedOn.join(" · ")}</div>}
      {!!game.otherEditions?.length && <div className="dwb-in-family">Other edition on {game.otherEditions.join(" · ")}</div>}
      {familyCopies > 0 && <div className="dwb-in-family"><FaUsers /> Available in {familyName || "Steam Family"} · {familyCopies} {familyCopies === 1 ? "copy" : "copies"}</div>}
    </>
  ), [game, mcScore, familyCopies, familyName]);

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
    const list: ActionMenuItem[] = [];
    const leave = (run: () => void) => () => { onLeave(); run(); };
    if (onAdd) list.push(["Add to Wishlist", leave(() => onAdd(game)), "wishlist"]);
    if (!readOnly) list.push(["ITAD Waitlist…", () => openWaitlistGame(game, onAdd ? leave(() => onAdd(game)) : undefined), "wishlist"]);
    if (onCollections) list.push(["Manage collections…", leave(() => onCollections(game)), "wishlist"]);
    if (onIgnore) list.push(["Ignore…", leave(() => onIgnore(game)), "wishlist"]);
    if (onRequestRemoveFromWishlist) list.push(["Remove from Wishlist…", leave(() => onRequestRemoveFromWishlist(game)), "wishlist"]);
    list.push([autoplay ? "Turn off trailer autoplay" : "Turn on trailer autoplay", toggleAutoplay, "playback"]);
    list.push([sound ? "Turn off trailer sound" : "Turn on trailer sound", toggleSound, "playback"]);
    if (onSimilar) list.push(["Find similar games", leave(() => onSimilar(game)), "links"]);
    list.push(["Open IsThereAnyDeal", () => { close(); openWebUrl(itadUrl); }, "links"]);
    if (mcUrl) list.push(["Open Metacritic", () => { close(); openWebUrl(mcUrl); }, "links"]);
    for (const code of new Set(rows.map(r => r.voucher))) {
      if (code) list.push(["Copy voucher · " + code, () => void copyVoucher(code), "links"]);
    }
    showModal(<ActionMenu title={game.name} actions={list} />);
  };
  const moveFocus = (source: EventTarget | null, step: -1 | 1, horizontal = false) => {
    const root = panel.current;
    if (!root) return false;
    if (!horizontal && scrollLongControl(root, source, step)) return true;
    const target = (horizontal ? horizontalTarget : verticalTarget)(root, source, step);
    if (!target) return false;
    if (!target.matches(".gpfocus, .dwb-highlight, :focus") && !focusGamepadElement(null, target)) return false;
    revealControl(root, target);
    return true;
  };

  const [tabRequest, setTabRequest] = useState(0);
  const lastRequest = useRef(0);
  useLayoutEffect(() => {
    const pricing = lastRequest.current !== tabRequest;
    lastRequest.current = tabRequest;
    const root = panel.current;
    if (!root) return;
    const target = root.querySelector<HTMLElement>(pricing
      ? ".dwb-detail-tabs .is-selected" : ".dwb-hero[aria-current=true]");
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
  }, [index, tabRequest]);

  const selectTab = useCallback((i: number) => {
    setTabIndex(i);
    setTabRequest(n => n + 1);
  }, []);
  const openReviewTab = useCallback((source: "steam" | "metacritic") => {
    selectTab(source === "metacritic" ? 4 : 3);
  }, [selectTab]);
  const move = (step: number) => {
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
        onCancelActionDescription={cinema ? "Exit fullscreen" : backLabel}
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
        onOptionsActionDescription={playAction}
        onOptionsButton={playAction ? event => {
          event.preventDefault();
          event.stopPropagation();
          if (!event.detail.is_repeat) media.current?.togglePlayback();
        } : undefined}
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
          if (button === TRIGGER_LEFT || button === TRIGGER_RIGHT) move(button === TRIGGER_LEFT ? -1 : 1);
          else if (!cinema && panel.current && isInDetailTabs(panel.current, event.target)) {
            const step = button === BUMPER_LEFT ? -1 : 1;
            selectTab((tabIndex + step + tabs.length) % tabs.length);
          } else media.current?.step(button === BUMPER_LEFT ? -1 : 1);
        }}>
        <div className="dwb-detail-layout">
          <div className="dwb-header-frame">
            <div className="dwb-detail-info">
              <Focusable flow-children="row" className="dwb-detail-nav">
                <div className="dwb-strip">
                  <DialogButton aria-label="Previous game" disabled={!index} onClick={() => move(-1)}><span className="dwb-bumper">LT</span></DialogButton>
                  <div ref={strip.track} className="dwb-strip-track">
                    {sequence.slice(strip.first, strip.end + 2).map((item, offset) => {
                      const pos = strip.first + offset;
                      const buffer = strip.buffer(pos);
                      // Cached and third-party games may not have StoreBrowse artwork yet.
                      const capsule = item.capsuleImage ||
                        "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + item.appId + "/capsule_231x87.jpg";
                      const art = <img title={item.name} data-dcc-ignore="true" src={capsule} alt={buffer ? "" : item.name}
                        onError={({ currentTarget }) => {
                          if (item.headerImage && currentTarget.getAttribute("src") === capsule && capsule !== item.headerImage) {
                            currentTarget.src = item.headerImage;
                          }
                        }} />;
                      return <div className="dwb-strip-tile" key={item.appId} style={strip.slot(pos)}>
                        {buffer ? art : <DialogButton className="dwb-hero" aria-label={item.name}
                          data-edge={pos < strip.start ? "left" : pos >= strip.end ? "right" : undefined}
                          aria-current={pos === index} preferredFocus={pos === index}
                          onClick={() => move(pos - index)}>{art}</DialogButton>}
                      </div>;
                    })}
                    <div className="dwb-strip-selection" aria-hidden="true" style={strip.slot(index)} />
                  </div>
                  <DialogButton aria-label="Next game" disabled={index === sequence.length - 1} onClick={() => move(1)}><span className="dwb-bumper">RT</span></DialogButton>
                  <span style={{ minWidth: (2 * String(sequence.length).length + 3) + "ch" }}>{index + 1} / {sequence.length}</span>
                </div>
              </Focusable>
              <HeaderPrice key={game.appId} {...prices} history={history} />
              <Focusable flow-children="row" className="dwb-detail-actions">
                {retailer && (retailer.url ?
                  <DialogButton className={retailerWins ? "dwb-best-store" : undefined}
                    aria-label={"Open " + retailer.shop + " · " + money(retailer.price) + (retailerWins ? " · Cheapest" : "")}
                    onOKActionDescription={"Open " + retailer.shop} onClick={() => visit(retailer)}>
                    <ShopIcon shop={retailer.shop} />
                    <span title={retailer.shop}><small>{retailer.shop}</small><strong>{money(retailer.price)}</strong></span>
                  </DialogButton> :
                  <span className={retailerWins ? "dwb-unlinked-offer dwb-best-store" : "dwb-unlinked-offer"} title={retailer.shop}><small>{retailer.shop}</small><strong>{money(retailer.price)}</strong></span>)}
                <DialogButton className={steamWins ? "dwb-best-store" : undefined}
                  aria-label={steamPrice ? "Steam Store · " + steamPrice + (steamWins ? " · Cheapest" : "") : "Steam Store"}
                  onOKActionDescription="Open Steam Store" onClick={() => visit()}>
                  <FaSteam /><span><small>Steam Store</small>{steamPrice && <strong>{steamPrice}</strong>}</span>
                </DialogButton>
              </Focusable>
            </div>
          </div>
          <div className="dwb-detail-pane">
            <Focusable className="dwb-details-content" flow-children="column">
              <GameOverview key={country + ":" + game.appId} game={game} country={country}
                profiles={profiles} nextId={sequence[index + 1]?.appId} previousId={sequence[index - 1]?.appId}
                hltb={hltb} cinema={cinema} toggleCinema={toggleCinema} autoplay={autoplay} sound={sound} toggleSound={toggleSound}
                mediaRef={media} onPlayAction={setPlayAction} release={release}
                facts={overviewFacts} steamReviews={steamReviews} mcReviews={mcReviews}
                mcScore={mcScore} mcUrl={mcUrl} onOpenReviews={openReviewTab} />
              <Focusable className="dwb-detail-tabs" flow-children="row">
                {tabs.map((label, i) => (
                  <Focusable key={label} focusClassName="dwb-highlight"
                    className={i === tabIndex ? "dwb-detail-tab is-selected" : "dwb-detail-tab"}
                    onActivate={() => selectTab(i)} onClick={() => selectTab(i)}>
                    {label}
                  </Focusable>
                ))}
              </Focusable>
              <div className="dwb-price-panel">
                {tab === "Bundles" ? (
                  <Bundles key={appId} country={country} game={game} games={[]} configured={!!dealsResp?.itadConfigured} />
                ) : tab === "Steam Reviews" ? (
                  <SteamReviewsPanel
                    key={appId}
                    appId={appId}
                    cache={steamReviews}
                    reviewPercent={game.reviewPercent}
                    reviewCount={game.reviewCount}
                    reviewLabel={game.reviewLabel}
                  />
                ) : tab === "Metacritic" ? (
                  <MetacriticReviewsPanel
                    key={appId}
                    appId={appId}
                    mcScore={mcScore}
                    mcUrl={mcUrl}
                    cache={mcReviews}
                  />
                ) : (
                  <PriceInsights key={game.appId} {...prices} history={history} />
                )}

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
