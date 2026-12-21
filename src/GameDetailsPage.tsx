import { focusGamepadElement } from "./gamepadFocus";
import { useDetailArt } from "./detailArt";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import { DialogButton, Focusable, GamepadButton, showModal } from "@decky/ui";
import { FaChevronLeft, FaChevronRight, FaSteam, FaStore, FaUsers } from "react-icons/fa";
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
import { countdown, detailOffers, formatCalendarDate, formatPrice, formatPriceGap,
  formatReviewCount, getMetacriticColor, getReviewColor, type StoreOffer } from "./utils";
import { horizontalTarget, isInDetailTabs, nextGame, pagingFocus, previousGame, primaryStore,
  revealControl, scrollLongControl, verticalTarget } from "./detailNavigation";
import { DETAIL_CSS } from "./detailStyles";
import { readTrailerPreference, saveTrailerPreference, type TrailerPreference } from "./trailerPreferences";
import { SteamOptions } from "./SteamOptions";
import { ButtonHint, useInputWatcher } from "./inputMode";

const tabs = ["All Deals", "Price History", "Steam Reviews", "Metacritic"] as const;
const sorts = ["Cheapest first", "Biggest discount", "Ending soon"] as const;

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

function useDetailPreference(key: TrailerPreference) {
  const [enabled, setEnabled] = useState(() => readTrailerPreference(key));
  const toggle = useCallback(() => {
    setEnabled(!enabled);
    saveTrailerPreference(key, !enabled);
  }, [enabled, key]);
  return [enabled, toggle] as const;
}

interface GameDetailsPageProps {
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
  game: initial, games, returnSection, returnTab, onReturn, onAdd, onIgnore, onCollections, onSimilar,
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
  const [autoplay, toggleAutoplay] = useDetailPreference("autoplay");
  const { scenes } = useDetailArt(game);
  const [sound, toggleSound] = useDetailPreference("sound");
  const backLabel = "Back to " + returnSection + (returnTab ? " · " + returnTab : "");
  const multiple = sequence.length > 1;
  const [pageFocus, setPageFocus] = useState(primaryStore);
  const media = useRef<MediaControls>(null);
  const [playAction, setPlayAction] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  useInputWatcher(panel);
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
  // Keep the price and destination together. Unlinked offers remain in All Deals.
  const store = rows.find(offer => offer.steam || offer.url);
  const storeName = !store || store.steam ? "Steam Store" : store.shop;
  const storeDetail = store?.voucher ? "Code · " + store.voucher
    : store && !store.steam && store.platform !== "DRM unspecified" ? store.platform : null;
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
    if (store && !store.steam) list.push(["Open Steam Store", () => visit(), "open"]);
    const leave = (run: () => void) => () => { onLeave(); run(); };
    if (onAdd) list.push(["Add to Wishlist", leave(() => onAdd(game)), "wishlist"]);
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
    const target = root.querySelector<HTMLElement>(pricing ? ".dwb-detail-tabs .is-selected" : pageFocus)
      ?? root.querySelector<HTMLElement>(primaryStore);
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
  }, [index, tabRequest, pageFocus]);

  const selectTab = useCallback((i: number) => {
    setTabIndex(i);
    setTabRequest(n => n + 1);
  }, []);
  const openReviewTab = useCallback((source: "steam" | "metacritic") => {
    selectTab(tabs.indexOf(source === "metacritic" ? "Metacritic" : "Steam Reviews"));
  }, [selectTab]);
  const move = (step: -1 | 1, focus = step === 1 ? nextGame : previousGame) => {
    const next = index + step;
    if (!sequence[next]) return;
    // A focused on-screen trigger must remain usable at the ends of the list.
    if (focus === nextGame && next === sequence.length - 1) focus = previousGame;
    if (focus === previousGame && next === 0) focus = nextGame;
    setPageFocus(focus);
    setIndex(next);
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
          // As in the browser, the bumpers move between the outermost items (games) and the
          // triggers between sections within one: the pricing tabs, or the trailer and screenshots.
          const { BUMPER_LEFT, BUMPER_RIGHT, TRIGGER_LEFT, TRIGGER_RIGHT } = GamepadButton;
          if (![BUMPER_LEFT, BUMPER_RIGHT, TRIGGER_LEFT, TRIGGER_RIGHT].includes(button)) return;
          event.stopPropagation();
          event.preventDefault();
          if (is_repeat) return;
          if (button === BUMPER_LEFT || button === BUMPER_RIGHT) {
            move(button === BUMPER_LEFT ? -1 : 1, pagingFocus(panel.current, event.target));
          } else if (!cinema && panel.current && isInDetailTabs(panel.current, event.target)) {
            const step = button === TRIGGER_LEFT ? -1 : 1;
            selectTab((tabIndex + step + tabs.length) % tabs.length);
          } else media.current?.step(button === TRIGGER_LEFT ? -1 : 1);
        }}>
        <div className="dwb-detail-layout">
          <div className="dwb-header-frame">
            <Focusable flow-children="row" className="dwb-detail-info">
              <div className="dwb-detail-nav">
                {multiple && <DialogButton aria-label="Previous game" onOKActionDescription="Previous game"
                  disabled={index === 0} preferredFocus={pageFocus === previousGame} onClick={() => move(-1)}>
                  <ButtonHint button="LB" className="dwb-bumper" label="Previous game"
                    pointer={<FaChevronLeft className="dwb-nav-glyph" aria-hidden="true" />} />
                </DialogButton>}
                <div className="dwb-detail-name" role="heading" aria-level={1} title={game.name}>{game.name}</div>
                {multiple && <>
                  <DialogButton aria-label="Next game" onOKActionDescription="Next game"
                    disabled={index === sequence.length - 1} preferredFocus={pageFocus === nextGame} onClick={() => move(1)}>
                    <ButtonHint button="RB" className="dwb-bumper" label="Next game"
                      pointer={<FaChevronRight className="dwb-nav-glyph" aria-hidden="true" />} />
                  </DialogButton>
                  <span className="dwb-game-position">{index + 1} / {sequence.length}</span>
                </>}
              </div>
              <HeaderPrice key={game.appId} {...prices} best={store} history={history} onOpenSteam={() => visit()} />
              <div className="dwb-detail-actions">
                <DialogButton preferredFocus={pageFocus !== previousGame && pageFocus !== nextGame}
                  aria-label={"Open " + storeName + (store ? " · " + money(store.price) : "") + (storeDetail ? " · " + storeDetail : "")}
                  onOKActionDescription={"Open " + storeName} onClick={() => visit(store)}
                  onSecondaryActionDescription={store?.voucher ? "Copy voucher" : undefined}
                  onSecondaryButton={store?.voucher ? () => void copyVoucher(store.voucher!) : undefined}>
                  <ShopIcon shop={store?.shop ?? "Steam"} />
                  <span title={storeName}><strong>{storeName}</strong>{storeDetail && <small>{storeDetail}</small>}</span>
                  <span aria-hidden="true">↗</span>
                </DialogButton>
              </div>
            </Focusable>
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
                <ButtonHint button="LT" className="dwb-bumper dwb-tab-hint" label="Previous tab" />
                {tabs.map((label, i) => (
                  <Focusable key={label} focusClassName="dwb-highlight"
                    className={i === tabIndex ? "dwb-detail-tab is-selected" : "dwb-detail-tab"}
                    onActivate={() => selectTab(i)} onClick={() => selectTab(i)}>
                    {label}
                  </Focusable>
                ))}
                <ButtonHint button="RT" className="dwb-bumper dwb-tab-hint" label="Next tab" />
              </Focusable>
              <div className="dwb-price-panel">
                {tab === "Steam Reviews" ? (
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
                          <small>Save {formatPriceGap(metrics.steamCents - offer.price, metrics.currency)}</small>}
                      </span>
                      <span className="dwb-ends">{countdown(offer.expiry, now).replace("Ends in ", "") || "—"}</span>
                    </Focusable>
                  ))}
                  <SteamOptions key={appId} game={game} country={country} />
                </>}
              </div>
            </Focusable>
          </div>
        </div>
      </Focusable>
    </main>
  );
};
