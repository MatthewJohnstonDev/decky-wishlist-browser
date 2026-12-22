import { SiEpicgames, SiGogdotcom } from "react-icons/si";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DialogBody, DialogButton, DialogHeader, Focusable, ModalRoot, showModal } from "@decky/ui";
import { FaAmazon, FaClock, FaSteam, FaUsers } from "react-icons/fa";
import { DeckCompatBadge } from "./DeckCompatIcon";
import { DEFAULT_VIEW } from "./types";
import type { Change } from "./changes";
import type { CardView, DealMetrics, HltbDisplayMode, WishlistGame } from "./types";
import {
  computeDealMetrics,
  countdown,
  formatCalendarDate,
  formatRelativeReleaseAge,
  formatFamilyBadgeLabel,
  formatHltbPill,
  formatPrice,
  formatReleaseDateShort,
  formatReviewCount,
  getMetacriticColor,
} from "./utils";

// Prevents decky-custom-cards from treating Wishlist Browser cards as Steam Library cards.
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

// Shared 60s countdown ticker subscribed only by mounted cards with active expiries.
const countdownListeners = new Set<(nowSec: number) => void>();
let countdownTimer: ReturnType<typeof setInterval> | null = null;
let countdownPaused = false;

function ensureCountdownTimer() {
  if (countdownPaused || countdownListeners.size === 0) {
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    return;
  }
  if (countdownTimer === null) {
    countdownTimer = setInterval(() => {
      const now = Date.now() / 1000;
      countdownListeners.forEach((fn) => fn(now));
    }, 60_000);
  }
}

export function setCountdownClockPaused(paused: boolean): void {
  if (countdownPaused === paused) return;
  countdownPaused = paused;
  ensureCountdownTimer();
  if (!paused && countdownListeners.size > 0) {
    const now = Date.now() / 1000;
    countdownListeners.forEach((fn) => fn(now));
  }
}

/** The last 24 hours of an offer. `always` also shows later deadlines, for lists ordered by them. */
const ExpiryBadge = React.memo(({ expiry, nowEpochSec, always }: { expiry: number | null; nowEpochSec: number; always?: boolean }) => {
  const [liveNow, setLiveNow] = useState(nowEpochSec);
  const remaining = countdown(expiry, liveNow);
  const endingSoon = expiry !== null && expiry - liveNow <= 86400;
  useEffect(() => {
    if (expiry === null) return;
    const now = Date.now() / 1000;
    // Catch up a stale page clock only when the displayed text or colour changes.
    if (countdown(expiry, now) !== remaining || (expiry - now <= 86400) !== endingSoon) {
      setLiveNow(now);
    }
    if (expiry <= now) return;
    const listener = (nowSec: number) => setLiveNow(nowSec);
    countdownListeners.add(listener);
    ensureCountdownTimer();
    return () => {
      countdownListeners.delete(listener);
      ensureCountdownTimer();
    };
  }, [expiry, nowEpochSec]);
  if (!remaining || (!endingSoon && !always)) return null;
  return (
    <span className="dwb-expiry" style={{ color: endingSoon ? "var(--dwb-warn)" : "var(--dwb-text-body)" }}>
      {remaining}
    </span>
  );
});

export interface GameCardProps {
  game: WishlistGame;
  preview?: boolean;
  country: string;
  hltbDisplay: HltbDisplayMode;
  view?: CardView;
  reason?: string;
  /** The price drop New Deals found this game by. */
  change?: Change;
  dealEnded?: boolean;
  rating?: 1 | -1;
  onRate?: (game: WishlistGame, direction: 1 | -1 | 0) => void;
  onDismiss?: (game: WishlistGame) => void;
  onSimilar?: (game: WishlistGame) => void;
  calendar?: "recent" | "upcoming";
  /** Show every known sale deadline, not only those in the next 24 hours. */
  showDeadline?: boolean;
  nowEpochSec?: number;
  onOpenDetails: (game: WishlistGame) => void;
  onOpenStore: (game: WishlistGame) => void;
  onRemoveOrIgnore?: (game: WishlistGame) => void;
  discover?: boolean;
  onCollections?: (game: WishlistGame) => void;
  onAdd?: (game: WishlistGame) => void;
  onFocusCard?: (appId: number) => void;
  registerCardElement?: (appId: number, el: HTMLDivElement | null) => void;
  registerCardNav?: (appId: number, handle: any) => void;
}

// Steam renders each label inside a native button glyph/label pair. Move the
// whole pair, accounting for footers that lay out their children in reverse.
function GameActionsHint() {
  const label = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    let menu: HTMLElement | null = label.current;
    while (menu?.parentElement) {
      const row: HTMLElement = menu.parentElement;
      const display = Array.from(row.children).find((child): child is HTMLElement =>
        child !== menu && child.querySelector(".dwb-display-hint") !== null
      );
      if (display) {
        const style = row.ownerDocument.defaultView?.getComputedStyle(row);
        if (!style?.display.includes("flex") || !style.flexDirection.startsWith("row")) return;
        const reversed = (style.flexDirection === "row-reverse") !== (style.direction === "rtl");
        const actions = menu;
        const oldActions = actions.style.order;
        const oldDisplay = display.style.order;
        actions.style.order = reversed ? "-1" : "1";
        display.style.order = reversed ? "-2" : "2";
        return () => {
          actions.style.order = oldActions;
          display.style.order = oldDisplay;
        };
      }
      menu = row;
    }
  }, []);
  return <span ref={label}>Game actions</span>;
}

export type ActionMenuItem = [label: string, run: () => void, group?: string];

interface ActionMenuProps {
  reason?: string;
  title: string;
  actions: ActionMenuItem[];
  closeModal?: () => void;
}

export function ActionMenu({ title, actions, reason, closeModal }: ActionMenuProps) {
  return (
    <ModalRoot className="dwb-action-menu" closeModal={closeModal} onCancel={closeModal}>
      <style>{`.dwb-action-menu { width:min(360px,86vw) !important; min-width:0 !important; box-sizing:border-box; overflow-wrap:anywhere; }
        .dwb-action-menu .dwb-action-title,
        .dwb-action-menu .DialogHeader { font-size:17px !important; line-height:1.25 !important; letter-spacing:normal !important; text-transform:none !important; margin-bottom:10px !important; }
        .dwb-action-menu button { width:100% !important; min-width:0 !important; text-align:left; white-space:normal; }
        .dwb-action-divider { height:1px; flex-shrink:0; background:rgba(255,255,255,0.14); margin:4px 2px; }`}</style>
      <DialogHeader className="dwb-action-title">{title}</DialogHeader>
      <DialogBody>
        {reason && <div style={{ color: "var(--dwb-accent-text)", fontSize: 14, marginBottom: 10, whiteSpace: "normal", overflowWrap: "anywhere" }}>{reason}</div>}
        <Focusable flow-children="column" style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: "54vh", overflowY: "auto" }}>
          {actions.map(([label, run, group], index) => {
            const prevGroup = index > 0 ? actions[index - 1][2] : undefined;
            const showDivider = Boolean(index > 0 && group && prevGroup && group !== prevGroup);
            return (
              <React.Fragment key={label}>
                {showDivider && <div className="dwb-action-divider" role="separator" />}
                <DialogButton style={{ flexShrink: 0 }} onClick={() => { closeModal?.(); run(); }}>
                  {label}
                </DialogButton>
              </React.Fragment>
            );
          })}
        </Focusable>
      </DialogBody>
    </ModalRoot>
  );
}

/** Why New Deals lists a game. Narrow cards drop the parts marked as extra. */
function describeDeal(change: Change, ended: boolean | undefined, deal: DealMetrics, game: WishlistGame, nowSec: number) {
  if (ended) {
    return { tier: "ended", text: "Sale ended" + (change.priceCents != null && change.currency
      ? ", was " + formatPrice(change.priceCents, change.currency) : "") };
  }
  const lowest = game.itad?.lowest;
  // Without price history, trust the record noted when the deal was found.
  if (deal.isHistoricalLow || (lowest?.priceCents == null && change.historicalLow)) {
    return { tier: "record", text: "★ Lowest price ever" };
  }
  if (deal.isNearHistoricalLow && lowest?.priceCents != null) {
    return { tier: "near", text: <>Close to its lowest<span className="dwb-found-extra"> ever</span>
      <span className="dwb-found-price">, {formatPrice(lowest.priceCents, lowest.currency)}</span></> };
  }
  const day = new Date(change.at), today = new Date(nowSec * 1000);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const when = day.toDateString() === today.toDateString() ? "today"
    : day.toDateString() === yesterday.toDateString() ? "yesterday"
      : "on " + day.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return { tier: "drop", text: <>Price dropped<span className="dwb-found-extra"> {when}</span></> };
}

export const GameCard: React.FC<GameCardProps> = React.memo(
  ({
    game,
    preview,
    country,
    hltbDisplay,
    view = DEFAULT_VIEW,
    calendar,
    showDeadline,
    reason,
    change,
    dealEnded,
    rating, onRate, onDismiss,
    onSimilar,
    nowEpochSec,
    onOpenDetails,
    onOpenStore,
    onRemoveOrIgnore, discover,
    onCollections,
    onAdd,
    onFocusCard,
    registerCardElement,
    registerCardNav,
  }) => {
    const appId = game.appId;

    const handleRef = useCallback(
      (el: HTMLDivElement | null) => {
        registerCardElement?.(appId, el);
      },
      [registerCardElement, appId]
    );

    const handleNavRef = useCallback(
      (handle: any) => {
        registerCardNav?.(appId, handle);
      },
      [registerCardNav, appId]
    );

    const handleActivate = useCallback(() => {
      onOpenDetails(game);
    }, [onOpenDetails, game]);

    const openActions = () => {
      const actions: ActionMenuItem[] = [];
      actions.push(["Deals & Details", handleActivate, "open"], ["Open Steam Store", () => onOpenStore(game), "open"]);
      if (onAdd) actions.push(["Add to Wishlist", () => onAdd(game), "wishlist"]);
      if (onCollections) actions.push(["Manage collections…", () => onCollections(game), "wishlist"]);
      if (onRemoveOrIgnore) {
        actions.push([discover || onAdd ? "Ignore…" : "Remove from Wishlist…", () => onRemoveOrIgnore(game), "wishlist"]);
      }
      if (onRate && game.tags?.length) {
        const choices: ActionMenuItem[] = [];
        if (rating !== 1) choices.push(["More like this", () => onRate(game, 1)]);
        if (rating !== -1) choices.push(["Less like this", () => onRate(game, -1)]);
        if (rating) choices.push(["Remove feedback", () => onRate(game, 0)]);
        actions.push(["Tune For You…", () => showModal(<ActionMenu title={game.name} actions={choices} />), "discover"]);
      }
      if (onDismiss) actions.push(["Hide from For You", () => onDismiss(game), "discover"]);
      if (onSimilar) actions.push(["Find similar games", () => onSimilar(game), "discover"]);
      showModal(<ActionMenu title={game.name} reason={reason} actions={actions} />);
    };

    const { fields, layout } = view;
    const now = nowEpochSec ?? Date.now() / 1000;
    const deal = computeDealMetrics(game, now);
    const { offer } = deal;
    const price = deal.bestPriceCents === null ? "" : game.isFree ? "Free" : offer
      ? formatPrice(offer.priceCents, offer.currency)
      : formatPrice(game.priceCents, deal.currency || country, game.formattedPrice);
    const regular = offer ? offer.regularCents : game.originalPriceCents;
    const original = regular != null && regular > (deal.bestPriceCents ?? 0)
      ? formatPrice(regular, deal.currency || country, offer ? null : game.formattedOriginalPrice)
      : !offer && regular == null ? game.formattedOriginalPrice : null;
    const lowest = fields.includes("low") && game.itad?.lowest;
    const lowestPrice = lowest && lowest.priceCents !== null && formatPrice(lowest.priceCents, lowest.currency);
    // Gold and mint match the deal colours in Deals & Details.
    const tier = lowest && price ? deal.isHistoricalLow ? "record" : deal.isNearHistoricalLow ? "near" : null : null;
    // New Deals cards say in words why the game is listed, judged by the price they show now.
    const found = change && describeDeal(change, dealEnded, deal, game, now);
    // The line explaining why a game is listed takes the space of the longer details.
    const hasLead = !!reason || !!found;
    // Compact cards drop the details line, so their Deck rating sits beside the store.
    const hasDetails = hasLead || fields.length > 0;
    const deckBadge = <DeckCompatBadge category={game.deckCategory} showLabel={hasDetails && !hasLead}
      controllerSupport={fields.includes("controller") ? game.controllerSupport : undefined} />;
    const playtime = fields.includes("playtime") && formatHltbPill(game.hltb, hltbDisplay);
    const date = calendar ? formatCalendarDate(game.releaseDate, game.releaseText)
      : fields.includes("release") && formatReleaseDateShort(game.releaseDate, game.releaseText);
    const age = calendar === "recent" && formatRelativeReleaseAge(game.releaseDate, nowEpochSec);

    const lowBadge = !found && tier && (
      <span className="dwb-deal-tier" data-tier={tier} data-short={tier === "record" ? "★" : "≈"}>
        {tier === "record" ? "★ All-time low" : "Near low"}
        {tier === "near" && lowestPrice && <span className="dwb-low-price"> {lowestPrice}</span>}
      </span>
    );
    const content = (
      <>
        <div className={`dwb-card-cover ${DCC_IGNORE_CLASS}`} data-dcc-ignore="true">
          {game.headerImage && <img src={game.headerImage} alt="" loading="lazy" decoding="async" />}
          {layout === "grid" && lowBadge}
          <ExpiryBadge expiry={deal.expiry} nowEpochSec={now} always={showDeadline} />
          {(!!game.ownedOn?.length || !!game.otherEditions?.length) &&
            <span className="dwb-ownership" data-edition={!game.ownedOn?.length} title={[
              game.ownedOn?.length && "Owned on " + game.ownedOn.join(", "),
              game.otherEditions?.length && "Other edition on " + game.otherEditions.join(", "),
            ].filter(Boolean).join(" · ")}>
              {game.ownedOn?.length ? "Owned" : "Other edition"}
              {(game.ownedOn?.length ? game.ownedOn : game.otherEditions ?? []).map(store => {
                const Icon = store === "Epic" ? SiEpicgames : store === "GOG" ? SiGogdotcom : FaAmazon;
                return <Icon key={store} aria-label={store} />;
              })}
            </span>}
        </div>
        <div className="dwb-title">
          <div className="dwb-name">
            <strong title={game.name}>{game.name}</strong>
            {layout === "list" && lowBadge}
            {!found && !tier && lowestPrice && <span className="dwb-low">Low {lowestPrice}</span>}
          </div>
          {date && <span className="dwb-date">{date}{age && ` · ${age}`}</span>}
        </div>
        <div className="dwb-offer">
          {price ? (
            <>
              <div className="dwb-price">
                {deal.bestDiscountPct > 0 && <b>−{deal.bestDiscountPct}%</b>}
                <strong>{price}</strong>
                {deal.bestDiscountPct > 0 && original && <s>{original}</s>}
              </div>
              <span className="dwb-shop" title={deal.bestShopName}>
                {deal.bestPriceSource === "steam" && <FaSteam />} {deal.bestShopName}
              </span>
            </>
          ) : <span>{calendar === "upcoming" ? "Price TBA" : "Price unavailable"}</span>}
          {!hasDetails && deckBadge}
        </div>
        <div className="dwb-meta">
          {reason && <span title={reason} className="dwb-match">{reason}</span>}
          {found && <span className="dwb-found" data-tier={found.tier}>{found.text}</span>}
          {fields.includes("reviews") && game.reviewPercent != null && (
            <span className="dwb-reviews" title={game.reviewCount + " reviews"} style={{ color: game.reviewPercent >= 70 ? "var(--dwb-accent-text)" : game.reviewPercent < 40 ? "var(--dwb-danger)" : "var(--dwb-warn)" }}>
              {game.reviewPercent}%{!!game.reviewCount && !hasLead && <span> ({formatReviewCount(game.reviewCount)})</span>}
            </span>
          )}
          {playtime && <span className="dwb-playtime" title={playtime}><FaClock /> {playtime}</span>}
          {fields.includes("family") && !!game.familyCopies && (
            <span className="dwb-family" title={formatFamilyBadgeLabel(game.familyCopies)}><FaUsers /> <span className="dwb-family-text">{formatFamilyBadgeLabel(game.familyCopies)}</span></span>
          )}
          {fields.includes("metacritic") && game.metacriticScore != null && (
            <span className="dwb-mc" style={{ color: getMetacriticColor(game.metacriticScore) }}>MC {game.metacriticScore}</span>
          )}
          {hasDetails && deckBadge}
        </div>
      </>
    );
    if (preview) return <div className={`dwb-card dwb-${layout} ${DCC_IGNORE_CLASS}`}>{content}</div>;

    return (
      <Focusable
        ref={registerCardElement ? handleRef : undefined}
        className={`dwb-card dwb-${layout}${dealEnded ? " dwb-deal-ended" : ""} ${DCC_IGNORE_CLASS}`}
        focusClassName="dwb-focused"
        onGamepadFocus={() => onFocusCard?.(appId)}
        onOKActionDescription="Deals & Details"
        onMenuActionDescription={<GameActionsHint />}
        onMenuButton={openActions}
        onActivate={handleActivate}
        onClick={handleActivate}
        {...({
          "data-dcc-ignore": "true",
          "data-dwb-appid": appId,
          ...(registerCardNav ? { navRef: handleNavRef } : {}),
        } as Record<string, unknown>)}
      >
        {content}
      </Focusable>
    );
  }
);

// --dwb-c is one pixel of the 1280px design. It grows with the screen and stops shrinking
// before the smallest text gets hard to read on the Deck. Container widths are in em, so the
// same rules hold at every scale.
export const CARD_CSS = `
  .dwb-card { --dwb-c:max(.8px, var(--dwb-u, 1px)); }
  .dwb-grid .dwb-deal-tier { position:absolute; bottom:7px; left:7px; padding:4px 8px; border-radius:5px;
    background:#091622f5; font-size:calc(14 * var(--dwb-c)); }
  .dwb-grid .dwb-card-cover:has(.dwb-ownership) .dwb-deal-tier { bottom:auto; left:auto; right:6px; top:6px; }
  .dwb-grid .dwb-card-cover:has(.dwb-ownership) .dwb-low-price { display:none; }
  .dwb-card .dwb-card-cover { position:relative; aspect-ratio:460/199; background:#101720; }
  .dwb-card-cover img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:50% 22%; display:block; }
  .dwb-ownership { position:absolute; bottom:7px; left:6px; display:flex; align-items:center; gap:.35em;
    color:#d2edff; font-size:calc(14 * var(--dwb-c)); font-weight:600; background:#081725ed; padding:4px 6px; border-radius:4px; }
  .dwb-ownership[data-edition=true] { color:#ffda94; }
  .dwb-list .dwb-ownership[data-edition=true]::before { content:"≈"; font-size:13px; }
  .dwb-ownership svg { width:15px; height:15px; }
  .dwb-list .dwb-ownership { font-size:0; gap:3px; padding:3px; }
  .dwb-expiry { position:absolute; top:6px; left:6px; padding:3px 7px; font-size:calc(14.5 * var(--dwb-c));
    font-weight:700; background:rgba(10,17,24,.94); border-radius:var(--dwb-radius-sm); }

  .dwb-card .dwb-title { padding:calc(9 * var(--dwb-c)) calc(13 * var(--dwb-c)) 0; min-width:0; flex:1; }
  .dwb-name { container-type:inline-size; display:flex; align-items:baseline; justify-content:space-between; gap:.6em;
    font-size:calc(15 * var(--dwb-c)); min-width:0; }
  @container (max-width:19em) {
    .dwb-grid .dwb-name strong { font-size:1.16em; letter-spacing:-.025em; }
  }
  .dwb-name strong { font-size:1.28em; line-height:1.3; letter-spacing:-.01em; color:var(--dwb-text); min-width:0;
    overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .dwb-deal-tier, .dwb-low { flex:none; white-space:nowrap; font-weight:650; }
  .dwb-deal-tier[data-tier=record] { color:var(--dwb-gold); }
  .dwb-deal-tier[data-tier=near] { color:var(--dwb-mint); }
  .dwb-low { color:var(--dwb-text-muted); font-weight:500; }
  .dwb-list .dwb-deal-tier { font-size:0; }
  .dwb-list .dwb-deal-tier::before { content:attr(data-short); font-size:calc(15 * var(--dwb-c)); }
  .dwb-list .dwb-low { display:none; }
  .dwb-deal-ended:not(.dwb-focused):not(.gpfocus) .dwb-card-cover img { opacity:.4; }
  .dwb-match { display:block; color:var(--dwb-accent-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .dwb-date { display:block; color:var(--dwb-accent-text); font-size:calc(15.5 * var(--dwb-c)); margin-top:3px; }

  .dwb-offer, .dwb-price, .dwb-meta, .dwb-deck { display:flex; align-items:center; }
  .dwb-offer { container-type:inline-size; gap:calc(9 * var(--dwb-c)); min-width:0; font-size:calc(15.5 * var(--dwb-c)); color:var(--dwb-text-soft);
    padding:calc(6 * var(--dwb-c)) calc(13 * var(--dwb-c)); }
  .dwb-offer:has(+ .dwb-meta:empty) { padding-bottom:calc(11 * var(--dwb-c)); }
  .dwb-price { flex:none; gap:.55em; white-space:nowrap; }
  .dwb-price strong { font-size:1.34em; font-weight:750; letter-spacing:-.01em; color:var(--dwb-text); }
  .dwb-price b { padding:.1em .42em; background:var(--dwb-sale-bg); color:var(--dwb-sale-text); border-radius:var(--dwb-radius-sm); }
  .dwb-price b + strong { color:var(--dwb-sale-price); }
  .dwb-price s { color:var(--dwb-text-muted); }
  .dwb-shop { margin-left:auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .dwb-shop svg { vertical-align:-.12em; }

  .dwb-meta { container-type:inline-size; gap:.9em; min-width:0; margin:0 calc(13 * var(--dwb-c));
    padding-bottom:calc(10 * var(--dwb-c)); font-size:calc(15 * var(--dwb-c)); white-space:nowrap; color:#d1e2ee; }
  .dwb-meta > span { flex:none; min-width:0; overflow:hidden; text-overflow:ellipsis; line-height:1.35; }
  .dwb-meta > span > svg { vertical-align:-.1em; }
  .dwb-meta > .dwb-playtime { flex:0 1 auto; }
  .dwb-meta > .dwb-match { flex:1 1 0; }
  .dwb-meta > .dwb-found { flex:0 1 auto; font-weight:650; color:var(--dwb-text-soft); }
  .dwb-found[data-tier=record] { color:var(--dwb-gold); }
  .dwb-found[data-tier=near] { color:var(--dwb-mint); }
  .dwb-found[data-tier=ended] { color:var(--dwb-warn); }
  .dwb-meta > .dwb-deck { margin-left:auto; }
  .dwb-meta:has(.dwb-match) .dwb-family-text { display:none; }
  .dwb-deck { gap:.4em; }
  @container (max-width:30em) {
    .dwb-meta:has(> :nth-child(4)) :is(.dwb-deck-label, .dwb-reviews span), .dwb-meta:has(> :nth-child(4)) .dwb-family-text { display:none; }
  }
  @container (max-width:29em) {
    .dwb-meta:has(.dwb-found) :is(.dwb-playtime, .dwb-family, .dwb-mc) { display:none; }
  }
  @container (max-width:22em) { .dwb-found-price { display:none; } }
  @container (max-width:18.5em) {
    .dwb-reviews span, .dwb-family-text, .dwb-low-price, .dwb-low { display:none; }
  }
  @container (max-width:18.5em) { .dwb-found-extra, .dwb-meta:has(.dwb-found) .dwb-reviews { display:none; } }
  /* In compact grids and list rows keep the shop readable without dropping the regular price. */
  @container (max-width:21em) {
    .dwb-price:has(s) { display:grid; grid-template-columns:auto auto; row-gap:1px; line-height:1.06; }
    .dwb-price:has(s) b { grid-row:1 / 3; padding-block:.28em; }
    .dwb-price:has(s) strong { grid-area:2 / 2; }
    .dwb-price s { grid-area:1 / 2; font-size:.92em; color:var(--dwb-text-soft); }
  }
  .dwb-meta:empty { display:none; }

  .dwb-card.dwb-list { display:grid; grid-template-columns:154px minmax(0, 1fr) 32% 25%;
    align-items:center; min-height:76px; }
  .dwb-list .dwb-card-cover { width:100%; aspect-ratio:460/215; }
  .dwb-list .dwb-title { padding:6px 12px; }
  .dwb-list .dwb-meta { grid-area:1 / 3; margin:0 12px 0 0; padding:6px 0; }
  .dwb-list .dwb-offer { grid-area:1 / 4; padding:6px 12px; justify-content:space-between; }
  .dwb-list:has(.dwb-meta:empty) .dwb-title { grid-column:2 / 4; }
`;
