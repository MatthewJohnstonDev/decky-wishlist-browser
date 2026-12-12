import { focusGamepadElement } from "./gamepadFocus";
import { PriceAlertsModal } from "./PriceAlertsModal";
import React, { useEffect, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import { DialogButton, DialogButtonPrimary, Focusable, GamepadButton, showModal } from "@decky/ui";
import { FaChevronLeft, FaChevronRight, FaSteam, FaStore, FaArrowLeft, FaUsers } from "react-icons/fa";
import { SiEa, SiEpicgames, SiGogdotcom, SiHumblebundle, SiItchdotio, SiUbisoft } from "react-icons/si";
import { ControllerSupportIcon, DeckCompatIcon, getControllerSupportLabel } from "./DeckCompatIcon";
import { ActionMenu } from "./GameCard";
import { GameOverview } from "./GameOverview";
import { HeaderPrice, PriceInsights, usePriceHistory } from "./PriceInsights";
import { fetchHltb, fetchMetacritic } from "./metadata";
import type { GameDealsResponse, HltbData, WishlistGame } from "./types";
import { fetchAppFamilyCopyCount, openSteamStorePage, openWebUrl } from "./steamClient";
import { countdown, detailOffers, formatCalendarDate, formatPrice,
  formatReviewCount, getDeckCompatInfo, getMetacriticColor, getReviewColor, type StoreOffer } from "./utils";
import { horizontalTarget, revealControl, verticalTarget } from "./detailNavigation";
import { DETAIL_CSS } from "./detailStyles";

const tabs = ["Overview", "All Deals", "Price History"] as const;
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

function useTrailerPreference(key: string) {
  const [enabled, setEnabled] = useState(() => {
    try { return window.localStorage.getItem(key) !== "false"; }
    catch { return true; }
  });
  const toggle = () => {
    setEnabled(!enabled);
    try { window.localStorage.setItem(key, String(!enabled)); }
    catch { toaster.toast({ title: "Trailer settings", body: "Preference only saved for this session." }); }
  };
  return [enabled, toggle] as const;
}

interface GameDetailsPageProps {
  game: WishlistGame;
  games?: WishlistGame[];
  onReturn: (appId: number) => void;
  onAdd?: (game: WishlistGame) => void;
  onIgnore?: (game: WishlistGame) => void;
  onCollections?: (game: WishlistGame) => void;
  country: string;
  familyName?: string;
  onHltbLoaded?: (appId: number, hltb: HltbData) => void;
  onMetacriticLoaded?: (
    appId: number,
    mc: { score: number | null; url: string | null; loaded: boolean }
  ) => void;
  onRequestRemoveFromWishlist?: (game: WishlistGame) => void;
  onLeave: () => void;
}

export const GameDetailsPage: React.FC<GameDetailsPageProps> = ({
  game: initial, games, onReturn, onAdd, onIgnore, onCollections,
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
  const [autoplay, toggleAutoplay] = useTrailerPreference("dwb-muted-autoplay");
  const [sound, toggleSound] = useTrailerPreference("dwb-trailer-sound");
  const firstHero = Math.max(0, Math.min(index - 2, sequence.length - 5));
  const [mcUrl, setMcUrl] = useState(game.metacriticUrl);
  const panel = useRef<HTMLDivElement>(null);
  const [dealsResp, setDealsResp] = useState<GameDealsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [hltb, setHltb] = useState(game.hltb);
  const [mcScore, setMcScore] = useState(game.metacriticScore);
  const [familyCopies, setFamilyCopies] = useState<number>(() => game.familyCopies ?? 0);

  useEffect(() => {
    let cancelled = false;
    setFamilyCopies(game.familyCopies ?? 0);
    fetchAppFamilyCopyCount(game.appId)
      .then((count) => {
        if (!cancelled && count > 0) {
          setFamilyCopies((prev) => Math.max(prev, count));
        }
      })
      .catch(() => {
        // Ignore family lookup errors
      });
    return () => {
      cancelled = true;
    };
  }, [game.appId, game.familyCopies]);

  const { appId, name, isComingSoon, metacriticLoaded, metacriticUrl } = game;
  const needsHltb = !game.hltb || game.hltb.stale;
  useEffect(() => {
    if (isComingSoon || !name || !needsHltb) return;
    let cancelled = false;
    void fetchHltb([{ appId, name }]).then(results => {
      const entry = results[appId];
      if (cancelled || !entry) return;
      setHltb(entry);
      onHltbLoaded?.(appId, entry);
    });
    return () => { cancelled = true; };
  }, [appId, name, isComingSoon, needsHltb, onHltbLoaded]);

  useEffect(() => {
    if (isComingSoon || metacriticLoaded) return;
    let cancelled = false;
    void fetchMetacritic([{ appId, name }]).then(results => {
      const entry = results[appId];
      if (cancelled || !entry?.loaded) return;
      setMcScore(entry.score);
      setMcUrl(entry.url || metacriticUrl);
      onMetacriticLoaded?.(appId, entry);
    });
    return () => { cancelled = true; };
  }, [appId, name, isComingSoon, metacriticLoaded, metacriticUrl, onMetacriticLoaded]);

  useEffect(() => {
    let cancelled = false;
    setDealsResp(null);
    setLoading(true);
    call<[number, string, string, boolean], GameDealsResponse>(
      "get_game_deals",
      game.appId,
      country,
      game.name,
      false
    )
      .then((res) => {
        if (cancelled) return;
        setDealsResp(res);
      })
      .catch(() => {
        // Non-fatal; show existing overview data
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [game.appId, game.name, country]);

  const deckInfo = getDeckCompatInfo(game.deckCategory);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 60000);
    return () => clearInterval(timer);
  }, []);

  const { snapshot, rows, metrics } = detailOffers(game, dealsResp, now);
  const best = rows[0];
  const id = dealsResp?.itadId ?? game.itad?.itadId ?? game.itadId;
  const itadUrl = dealsResp?.itadUrl || game.itad?.itadUrl || `https://isthereanydeal.com/steam/app/${game.appId}/`;
  const offerKeys = new Map(rows.map((offer, i) => [offer, offer.shop + ":" + i]));
  const offers = [...rows];
  if (sort === 1) offers.sort((a, b) => b.cut - a.cut);
  if (sort === 2) offers.sort((a, b) => (a.expiry ?? Infinity) - (b.expiry ?? Infinity));
  const money = (price: number) => formatPrice(price, metrics.currency);
  const controller = getControllerSupportLabel(game.controllerSupport);
  const release = formatCalendarDate(game.releaseDate, game.releaseText);
  const publisher = game.publishers?.join(", ") || game.developers?.join(", ");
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
    const root = panel.current;
    if (!root) return false;
    const target = (horizontal ? horizontalTarget : verticalTarget)(root, source, step);
    if (!target) return false;
    if (!target.matches(".gpfocus, .dwb-highlight, :focus") && !focusGamepadElement(null, target)) return false;
    revealControl(root, target);
    return true;
  };

  useEffect(() => {
    if (!panel.current) return;
    const frame = window.requestAnimationFrame(() => {
      const root = panel.current;
      if (!root) return;
      const selected = root.querySelector<HTMLElement>(".dwb-detail-tabs .is-selected");
      if (!selected) return;
      revealControl(root, selected);
      focusGamepadElement(null, selected);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [index, tabIndex]);

  const switchTab = (step: number) => setTabIndex(i => (i + step + tabs.length) % tabs.length);
  const move = (step: number) => {
    const next = sequence[index + step];
    if (!next || !step) return;
    setIndex(index + step);
    setCinema(false);
    setDealsResp(null);
    setLoading(true);
    setMcUrl(next.metacriticUrl);
    setMcScore(next.metacriticScore);
    setFamilyCopies(next.familyCopies ?? 0);
    setHltb(next.hltb);
  };

  return (
    <main className={cinema ? "dwb-detail-page dwb-cinema" : "dwb-detail-page"} aria-label="Deals & Details">
      <style>{DETAIL_CSS}</style>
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
        <Focusable flow-children="row" className="dwb-detail-nav">
          <DialogButton onClick={close}><FaArrowLeft /> Back</DialogButton>
          <DialogButton aria-label="Previous game" disabled={!index} onClick={() => move(-1)}><FaChevronLeft /> LT</DialogButton>
          {sequence.slice(firstHero, firstHero + 5).map((item, offset) => (
            <DialogButton key={item.appId} className="dwb-hero" aria-label={item.name}
              aria-current={item.appId === game.appId}
              onClick={() => move(firstHero + offset - index)}>
              <img title={item.name} data-dcc-ignore="true" src={item.headerImage} alt={item.name} />
            </DialogButton>
          ))}
          <DialogButton aria-label="Next game" disabled={index === sequence.length - 1} onClick={() => move(1)}>RT <FaChevronRight /></DialogButton>
          <span>{index + 1} / {sequence.length}</span>
        </Focusable>
        <div className="dwb-detail-layout">
          <div className="dwb-detail-info">
            <div className="dwb-detail-copy">
              <div className="dwb-heading">
                <div className="dwb-detail-name" title={game.name}>{game.name}</div>
                {publisher && <span title={publisher}>{publisher}</span>}
                {release && <span>{release}</span>}
              </div>
              <div className="dwb-detail-badges">
                <span><DeckCompatIcon category={game.deckCategory} size={17} />{deckInfo.label}</span>
                {controller && <span><ControllerSupportIcon support={game.controllerSupport} />{controller}</span>}
                {game.reviewPercent != null && <span style={{ color: getReviewColor(game.reviewPercent) }}>
                  {game.reviewPercent}% positive ({formatReviewCount(game.reviewCount)})
                </span>}
                {mcScore != null && <span style={{ color: getMetacriticColor(mcScore) }}>Metacritic {mcScore}</span>}
                {game.isEarlyAccess && <span>Early Access</span>}
              </div>
              {familyCopies > 0 && <div className="dwb-in-family"><FaUsers /> Available in {familyName || "Steam Family"} · {familyCopies} {familyCopies === 1 ? "copy" : "copies"}</div>}
            </div>
            <HeaderPrice {...prices} history={history} />
          </div>
          <div className="dwb-detail-pane">
            <Focusable className="dwb-detail-tabs" flow-children="row">
              <DialogButton aria-label="Previous tab" onClick={() => switchTab(-1)}>LB</DialogButton>
              {tabs.map((label, i) => (
                <Focusable key={label} preferredFocus={i === tabIndex} focusClassName="dwb-highlight"
                  className={i === tabIndex ? "dwb-detail-tab is-selected" : "dwb-detail-tab"}
                  onActivate={() => setTabIndex(i)} onClick={() => setTabIndex(i)}>
                  {label}
                </Focusable>
              ))}
              <DialogButton aria-label="Next tab" onClick={() => switchTab(1)}>RB</DialogButton>
            </Focusable>

            <Focusable className="dwb-details-content" flow-children="column">
              <PriceInsights key={game.appId} {...prices} history={history} />
              {tab === "Overview" && <GameOverview key={"overview-" + game.appId} game={game} country={country}
                hltb={hltb} cinema={cinema} toggleCinema={() => setCinema(v => !v)} autoplay={autoplay} sound={sound} toggleSound={toggleSound} />}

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
                {offers.map(offer => (
                  <Focusable key={offerKeys.get(offer)} flow-children="row" className="dwb-retail-row"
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
            </Focusable>
            <Focusable flow-children="row" className="dwb-detail-actions">
              {best && !best.steam && best.url &&
                <DialogButtonPrimary onClick={() => visit(best)}><span title={best.shop}>Open {best.shop} · {money(best.price)}</span></DialogButtonPrimary>}
              <DialogButton onClick={() => visit()}>Steam Store</DialogButton>
              <DialogButton onClick={actions}>Game actions</DialogButton>
            </Focusable>
          </div>
        </div>
      </Focusable>
    </main>
  );
};
