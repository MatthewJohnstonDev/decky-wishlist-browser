import { SiEpicgames, SiGogdotcom } from "react-icons/si";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DialogBody, DialogButton, DialogHeader, Focusable, ModalRoot, showModal } from "@decky/ui";
import { FaAmazon, FaClock, FaSteam, FaUsers } from "react-icons/fa";
import { DeckCompatBadge } from "./DeckCompatIcon";
import { DEFAULT_VIEW } from "./types";
import type { CardView, HltbDisplayMode, WishlistGame } from "./types";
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
  getReviewColor,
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

const ExpiryBadge = React.memo(({ expiry, nowEpochSec }: { expiry: number | null; nowEpochSec: number }) => {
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
  if (!remaining) return null;
  return (
    <span className="dwb-expiry" style={{ color: endingSoon ? "var(--dwb-warn)" : "var(--dwb-text-body)" }}>
      {remaining}
    </span>
  );
});

export interface GameCardProps {
  game: WishlistGame;
  country: string;
  hltbDisplay: HltbDisplayMode;
  view?: CardView;
  reason?: string;
  dealNote?: string;
  dealEnded?: boolean;
  rating?: 1 | -1;
  onRate?: (game: WishlistGame, direction: 1 | -1 | 0) => void;
  onDismiss?: (game: WishlistGame) => void;
  onSimilar?: (game: WishlistGame) => void;
  calendar?: "recent" | "upcoming";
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

export const GameCard: React.FC<GameCardProps> = React.memo(
  ({
    game,
    country,
    hltbDisplay,
    view = DEFAULT_VIEW,
    calendar,
    reason,
    dealNote,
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
    const original = !offer ? game.formattedOriginalPrice
      : offer.regularCents && offer.regularCents > (offer.priceCents ?? 0)
        ? formatPrice(offer.regularCents, offer.currency)
        : null;
    const lowest = fields.includes("low") && game.itad?.lowest;
    // Gold and mint match the deal colours in Deals & Details.
    const tier = lowest && price ? deal.isHistoricalLow ? "record" : deal.isNearHistoricalLow ? "near" : null : null;
    const playtime = fields.includes("playtime") && formatHltbPill(game.hltb, hltbDisplay);
    const date = calendar ? formatCalendarDate(game.releaseDate, game.releaseText)
      : fields.includes("release") && formatReleaseDateShort(game.releaseDate, game.releaseText);
    const age = calendar === "recent" && formatRelativeReleaseAge(game.releaseDate, nowEpochSec);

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
        <div className={`dwb-card-cover ${DCC_IGNORE_CLASS}`} data-dcc-ignore="true">
          <img src={game.headerImage} alt="" loading="lazy" decoding="async" />
          <ExpiryBadge expiry={deal.expiry} nowEpochSec={now} />
          {tier && <span className="dwb-deal-tier" data-tier={tier} data-short={tier === "record" ? "★" : "≈"}>
            {tier === "record" ? "★ All-time low" : "Near low"}
          </span>}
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
          <DeckCompatBadge category={game.deckCategory}
            controllerSupport={fields.includes("controller") ? game.controllerSupport : undefined} />
        </div>
        <div className="dwb-title">
          <strong>{game.name}</strong>
          {dealNote && <span className="dwb-match dwb-deal-note">{dealNote}</span>}
          {reason && <span title={reason} className="dwb-match">{reason}</span>}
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
        </div>
        <div className="dwb-meta">
          {fields.includes("reviews") && game.reviewPercent != null && (
            <span className="dwb-reviews" title={game.reviewCount + " reviews"} style={{ color: getReviewColor(game.reviewPercent) }}>
              {game.reviewPercent}%{!!game.reviewCount && <span> ({formatReviewCount(game.reviewCount)})</span>}
            </span>
          )}
          {playtime && <span title={playtime}><FaClock size={11} /> {playtime}</span>}
          {fields.includes("family") && !!game.familyCopies && (
            <span title={formatFamilyBadgeLabel(game.familyCopies)}><FaUsers /> <span className="dwb-family-text">{formatFamilyBadgeLabel(game.familyCopies)}</span></span>
          )}
          {lowest && lowest.priceCents !== null && !deal.isHistoricalLow && (
            <span>Low {formatPrice(lowest.priceCents, lowest.currency)}</span>
          )}
          {fields.includes("metacritic") && game.metacriticScore != null && (
            <span className="dwb-mc" style={{ color: getMetacriticColor(game.metacriticScore) }}>MC {game.metacriticScore}</span>
          )}
        </div>
      </Focusable>
    );
  }
);

export const CARD_CSS = `
  .dwb-card .dwb-card-cover { position:relative; aspect-ratio:460/215; background:#101720; }
  .dwb-card-cover img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; }
  .dwb-ownership { position:absolute; bottom:7px; left:6px; display:flex; align-items:center; gap:.35em;
    color:#d2edff; font-size:12px; font-weight:600; background:#081725ed; padding:4px 6px; border-radius:4px; }
  .dwb-ownership[data-edition=true] { color:#ffda94; }
  .dwb-list .dwb-ownership[data-edition=true]::before { content:"≈"; font-size:13px; }
  .dwb-ownership svg { width:15px; height:15px; }
  .dwb-list .dwb-ownership { font-size:0; gap:3px; padding:3px; }
  .dwb-expiry, .dwb-deal-tier { position:absolute; top:6px; left:6px; padding:3px 7px; font-size:12px;
    font-weight:700; background:rgba(10,17,24,.92); border-radius:var(--dwb-radius-sm); }
  .dwb-deal-tier { left:auto; right:6px; white-space:nowrap; }
  .dwb-deal-tier[data-tier=record] { color:var(--dwb-gold); box-shadow:inset 0 0 0 1px rgba(255,218,112,.55); }
  .dwb-deal-tier[data-tier=near] { color:var(--dwb-mint); box-shadow:inset 0 0 0 1px rgba(131,230,191,.45); }
  .dwb-list .dwb-deal-tier { font-size:0; padding:3px 6px; }
  .dwb-list .dwb-deal-tier::before { content:attr(data-short); font-size:12px; }
  .dwb-card .dwb-title { padding:10px 12px 0; min-width:0; flex:1; }
  .dwb-title strong { font-size:16px; line-height:1.25; color:var(--dwb-text); overflow:hidden;
    display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow-wrap:anywhere; }
  .dwb-deal-ended:not(.dwb-focused):not(.gpfocus) .dwb-card-cover img { opacity:.4; }
  .dwb-match.dwb-deal-note { color:#ffd893; }
  .dwb-match { display:block; color:var(--dwb-accent-text); margin-top:4px; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .dwb-match[title] { white-space: normal; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .dwb-date { display:block; color:var(--dwb-accent-text); font-size:14px; margin-top:4px; }
  .dwb-offer, .dwb-price, .dwb-meta {
    display:flex; align-items:center; gap:5px 9px; font-size:13px; color:var(--dwb-text-soft);
  }
  .dwb-offer { min-width:0; justify-content:space-between; padding:9px 12px 11px; }
  .dwb-price { flex:none; white-space:nowrap; }
  .dwb-price strong { font-size:17px; color:var(--dwb-text); }
  .dwb-price b { padding:3px 6px; background:var(--dwb-sale-bg); color:var(--dwb-sale-text); border-radius:var(--dwb-radius-sm); }
  .dwb-price b + strong { color:var(--dwb-sale-price); }
  .dwb-price s { color:var(--dwb-text-muted); }
  .dwb-shop { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .dwb-meta { container-type:inline-size; flex-wrap:nowrap; white-space:nowrap; min-width:0; margin:0 12px; border-top:1px solid rgba(var(--dwb-white),.11); padding:8px 0 10px; color:var(--dwb-accent-text); }
  .dwb-meta > span { min-width:0; overflow:hidden; text-overflow:ellipsis; line-height:18px; }
  .dwb-meta > :is(.dwb-mc,.dwb-reviews) { flex:none; }
  @container (max-width:340px) {
    .dwb-meta:has(> :nth-child(4)) .dwb-reviews span, .dwb-family-text { display:none; }
  }
  @container (max-width:255px) {
    .dwb-reviews span { display:none; }
    .dwb-meta > span { font-size:12px; }
  }
  .dwb-meta:empty { display:none; }
  .dwb-card.dwb-list { display:grid; grid-template-columns:154px minmax(0, 1fr) 32% 25%;
    align-items:center; min-height:76px; }
  .dwb-list .dwb-card-cover { width:100%; }
  .dwb-list .dwb-title { padding:6px 12px; }
  .dwb-list .dwb-meta { grid-area:1 / 3; border:0; margin:0; padding:6px 0; }
  .dwb-list .dwb-offer { grid-area:1 / 4; padding:6px 12px; }
  .dwb-list:has(.dwb-meta:empty) .dwb-title { grid-column:2 / 4; }
  .dwb-card.dwb-list.dwb-focused, .dwb-card.dwb-list.gpfocus { transform:none; background:#233c54; }
`;
