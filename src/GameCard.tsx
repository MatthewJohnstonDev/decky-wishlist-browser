import React, { useCallback } from "react";
import { Focusable } from "@decky/ui";
import { FaSteam, FaUsers } from "react-icons/fa";
import { DeckCompatBadge } from "./DeckCompatIcon";
import { ItadIcon } from "./ItadIcon";
import type { HltbDisplayMode, WishlistGame } from "./types";
import {
  computeDealMetrics,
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

export interface GameCardProps {
  game: WishlistGame;
  country: string;
  hltbDisplay: HltbDisplayMode;
  variant: "wishlist" | "discover";
  onOpenDetails: (game: WishlistGame) => void;
  onSecondaryAction: (game: WishlistGame) => void;
  onOptionsAction?: (game: WishlistGame) => void;
  onMenuAction?: (game: WishlistGame) => void;
  onFocusCard?: (appId: number) => void;
  registerCardElement?: (appId: number, el: HTMLDivElement | null) => void;
  registerCardNav?: (appId: number, handle: any) => void;
}

export const GameCard: React.FC<GameCardProps> = React.memo(
  ({
    game,
    country,
    hltbDisplay,
    variant,
    onOpenDetails,
    onSecondaryAction,
    onOptionsAction,
    onMenuAction,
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

    const handleSecondary = useCallback(() => {
      onSecondaryAction(game);
    }, [onSecondaryAction, game]);

    const handleOptions = useCallback(() => {
      onOptionsAction?.(game);
    }, [onOptionsAction, game]);

    const handleMenu = useCallback(() => {
      onMenuAction?.(game);
    }, [onMenuAction, game]);

    const handleGamepadFocus = useCallback(() => {
      onFocusCard?.(appId);
    }, [onFocusCard, appId]);

    const deals = computeDealMetrics(game);
    const hltbText = formatHltbPill(game.hltb, hltbDisplay);
    const releaseDateLabel = formatReleaseDateShort(game.releaseDate, game.releaseText);
    const hasMc = game.metacriticScore !== null && game.metacriticScore !== undefined;
    const steamPriceStr = game.isFree
      ? "Free"
      : formatPrice(game.priceCents, country, game.formattedPrice) || "Price unavailable";
    const showItadPrice = Boolean(deals.bestPriceSource === "itad" && game.itad?.current);
    const displayPriceStr =
      showItadPrice && game.itad?.current
        ? formatPrice(game.itad.current.priceCents, game.itad.current.currency)
        : steamPriceStr;
    const displayOriginalPriceStr =
      showItadPrice && game.itad?.current
        ? game.itad.current.regularCents !== null &&
          game.itad.current.priceCents !== null &&
          game.itad.current.regularCents > game.itad.current.priceCents
          ? formatPrice(game.itad.current.regularCents, game.itad.current.currency)
          : null
        : game.discountPct > 0 && game.formattedOriginalPrice
          ? game.formattedOriginalPrice
          : null;
    const isDiscounted = Boolean(
      displayOriginalPriceStr ||
        (showItadPrice ? (game.itad?.current?.cut ?? 0) > 0 : game.discountPct > 0)
    );
    const lowest = game.itad?.lowest;

    const isDiscover = variant === "discover";

    return (
      <Focusable
        ref={registerCardElement ? handleRef : undefined}
        className={`dwb-card ${DCC_IGNORE_CLASS}`}
        focusClassName="dwb-focused"
        onGamepadFocus={onFocusCard ? handleGamepadFocus : undefined}
        onOKActionDescription="Deals & Details"
        onSecondaryActionDescription={isDiscover ? "Wishlist" : "Open Steam Store"}
        onSecondaryButton={handleSecondary}
        onOptionsActionDescription={
          onOptionsAction ? (isDiscover ? "Ignore" : "Remove from Wishlist") : undefined
        }
        onOptionsButton={onOptionsAction ? handleOptions : undefined}
        onMenuActionDescription={onMenuAction ? "Steam Store" : undefined}
        onMenuButton={onMenuAction ? handleMenu : undefined}
        onActivate={handleActivate}
        onClick={handleActivate}
        {...({
          "data-dcc-ignore": "true",
          ...(registerCardNav ? { navRef: handleNavRef } : {}),
        } as Record<string, unknown>)}
      >
        {/* Cover Image */}
        <div
          className={`dwb-card-cover ${DCC_IGNORE_CLASS}`}
          data-dcc-ignore="true"
          style={{
            position: "relative",
            width: "100%",
            aspectRatio: "460 / 215",
            backgroundColor: "#101720",
            overflow: "hidden",
          }}
        >
          <img
            src={game.headerImage}
            alt={game.name}
            loading="lazy"
            decoding="async"
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              display: "block",
            }}
          />

          <div
            style={{
              position: "absolute",
              top: "8px",
              left: "8px",
              right: "8px",
              display: "flex",
              alignItems: "flex-start",
              gap: "6px",
            }}
          >
            {/* Top-left Historical Low badge */}
            {(deals.isHistoricalLow || deals.isNearHistoricalLow) && (
              <span
                style={{
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  backgroundColor: deals.isHistoricalLow
                    ? "#ffd75e"
                    : "rgba(255, 215, 94, 0.9)",
                  color: "#1a1400",
                  fontSize: "10px",
                  fontWeight: deals.isHistoricalLow ? 800 : 700,
                  padding: "2px 6px",
                  borderRadius: "4px",
                }}
              >
                {deals.isHistoricalLow ? "★ ALL-TIME LOW" : "NEAR LOW"}
              </span>
            )}

            {/* Top-right Discount badge */}
            {deals.bestDiscountPct > 0 && (
              <span
                title={
                  deals.bestDiscountSource === "itad"
                    ? `Third-party deal (${deals.bestDiscountShopName})`
                    : "Steam discount"
                }
                style={{
                  flexShrink: 0,
                  marginLeft: "auto",
                  backgroundColor: "#4c6b22",
                  color: "#beee11",
                  border: "none",
                  fontSize: "11px",
                  fontWeight: 800,
                  padding: "2px 6px",
                  borderRadius: "4px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  whiteSpace: "nowrap",
                  boxSizing: "border-box",
                }}
              >
                {deals.bestDiscountSource === "itad" ? (
                  <ItadIcon size={10} color="currentColor" />
                ) : (
                  <FaSteam size={10} style={{ flexShrink: 0 }} />
                )}
                <span>-{deals.bestDiscountPct}%</span>
              </span>
            )}
          </div>

          {/* Bottom-left Steam Family badge */}
          {(game.familyCopies ?? 0) > 0 && (
            <span
              style={{
                position: "absolute",
                bottom: "8px",
                left: "8px",
                backgroundColor: "rgba(18, 42, 66, 0.92)",
                color: "#8ed1fc",
                border: "1px solid rgba(102, 192, 244, 0.65)",
                fontSize: "10px",
                fontWeight: 700,
                padding: "2px 6px",
                borderRadius: "4px",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                whiteSpace: "nowrap",
              }}
            >
              <FaUsers size={10} />
              <span>{formatFamilyBadgeLabel(game.familyCopies ?? 0)}</span>
            </span>
          )}

          {/* Bottom-right Controller + Deck compatibility badge */}
          <DeckCompatBadge
            category={game.deckCategory}
            controllerSupport={game.controllerSupport}
          />
        </div>

        {/* Body */}
        <div
          style={{
            padding: "10px 12px 12px",
            display: "flex",
            flexDirection: "column",
            gap: "7px",
            flex: 1,
            minWidth: 0,
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              fontSize: "14px",
              fontWeight: 700,
              color: "#ffffff",
              lineHeight: 1.25,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}
          >
            {game.name}
          </div>

          {/* Lowest Price Row (Steam or ITAD) */}
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                flexWrap: "wrap",
                rowGap: "3px",
                columnGap: "8px",
                minWidth: 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                  minWidth: 0,
                }}
              >
                {showItadPrice ? (
                  <ItadIcon size={12} />
                ) : (
                  <FaSteam size={12} color="#66c0f4" style={{ flexShrink: 0 }} />
                )}
                <span
                  style={{
                    fontSize: "15px",
                    fontWeight: 800,
                    color: isDiscounted ? "#beee11" : "#ffffff",
                    whiteSpace: "nowrap",
                  }}
                >
                  {displayPriceStr}
                </span>
                {displayOriginalPriceStr && (
                  <span
                    style={{
                      fontSize: "11px",
                      color: "#76808c",
                      textDecoration: "line-through",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {displayOriginalPriceStr}
                  </span>
                )}
              </div>

              {lowest && lowest.priceCents !== null && (
                <span
                  style={{
                    fontSize: "11px",
                    color: "#8f98a0",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  Low: {formatPrice(lowest.priceCents, lowest.currency)}
                </span>
              )}
            </div>
          </div>

          {/* Footer Metadata: Reviews + Release Date + MC + HLTB */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              rowGap: "5px",
              columnGap: "6px",
              paddingTop: "6px",
              borderTop: "1px solid rgba(255,255,255,0.06)",
              fontSize: "11px",
              minWidth: 0,
            }}
          >
            <span
              style={{
                color: getReviewColor(game.reviewPercent),
                fontWeight: 600,
                whiteSpace: "nowrap",
              }}
            >
              {game.reviewPercent !== null
                ? `${game.reviewPercent}% (${formatReviewCount(game.reviewCount)})`
                : !isDiscover && game.isComingSoon
                  ? game.releaseText || "Upcoming"
                  : "No reviews"}
            </span>

            {releaseDateLabel && (
              <span
                style={{
                  color: "#8f98a0",
                  fontWeight: 500,
                  whiteSpace: "nowrap",
                }}
              >
                {releaseDateLabel}
              </span>
            )}

            {(hasMc || hltbText) && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "5px",
                  minWidth: 0,
                }}
              >
                {hasMc && (
                  <span
                    style={{
                      backgroundColor: "rgba(0, 0, 0, 0.35)",
                      color: getMetacriticColor(game.metacriticScore!),
                      border: `1px solid ${getMetacriticColor(game.metacriticScore!)}`,
                      padding: "1px 5px",
                      borderRadius: "4px",
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                    }}
                  >
                    MC {game.metacriticScore}
                  </span>
                )}
                {hltbText && (
                  <span
                    style={{
                      backgroundColor: "rgba(102, 192, 244, 0.16)",
                      color: "#9fd6f9",
                      padding: "2px 6px",
                      borderRadius: "4px",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                    }}
                  >
                    ⏱ {hltbText}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </Focusable>
    );
  }
);
