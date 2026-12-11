import React, { useMemo } from "react";
import { Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { FaSteam, FaUsers } from "react-icons/fa";
import { DeckCompatBadge } from "./DeckCompatIcon";
import { ItadIcon } from "./ItadIcon";
import { openSteamStorePage } from "./steamClient";
import type { HltbDisplayMode, WishlistGame } from "./types";
import {
  chunkIntoRows,
  computeDealMetrics,
  formatCalendarDate,
  formatFamilyBadgeLabel,
  formatHltbPill,
  formatPrice,
  formatRelativeReleaseAge,
  formatReviewCount,
  getMetacriticColor,
  getReviewColor,
} from "./utils";

interface RecentReleasesTabProps {
  games: WishlistGame[];
  nowEpochSec: number;
  country: string;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  onOpenDetails: (game: WishlistGame) => void;
  onRequestRemoveFromWishlist?: (game: WishlistGame) => void;
}

// Prevents decky-custom-cards from treating Recent Releases cards as Steam Library cards.
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

export const RecentReleasesTab: React.FC<RecentReleasesTabProps> = React.memo(({
  games,
  nowEpochSec,
  country,
  hltbDisplay,
  cardsPerRow,
  onOpenDetails,
  onRequestRemoveFromWishlist,
}) => {
  const rows = useMemo(() => chunkIntoRows(games, cardsPerRow), [games, cardsPerRow]);

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "14px" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <span style={{ fontSize: "16px", fontWeight: 700, color: "#ffffff" }}>
          Recently Released (Last 30 Days)
        </span>
        <span
          style={{
            fontSize: "11px",
            fontWeight: 700,
            color: "#66c0f4",
            backgroundColor: "rgba(102, 192, 244, 0.14)",
            padding: "2px 8px",
            borderRadius: "999px",
          }}
        >
          {games.length}
        </span>
      </div>

      {games.length === 0 ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.09)",
            borderRadius: "10px",
            padding: "30px 24px",
            textAlign: "center",
            color: "#c6d4df",
          }}
        >
          No wishlisted games were released in the last 30 days.
        </div>
      ) : (
        rows.map((row, rowIdx) => (
          <Focusable
            key={`recent-row-${rowIdx}`}
            flow-children="row"
            navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
              gap: "14px",
            }}
          >
            {row.map((game) => {
              const deals = computeDealMetrics(game);
              const hltbText = formatHltbPill(game.hltb, hltbDisplay);
              const dateBadge = formatCalendarDate(game.releaseDate, game.releaseText);
              const relativeAge = formatRelativeReleaseAge(game.releaseDate, nowEpochSec);
              const hasMc =
                game.metacriticScore !== null && game.metacriticScore !== undefined;
              const steamPriceStr = game.isFree
                ? "Free"
                : formatPrice(game.priceCents, country, game.formattedPrice) ||
                  "Price unavailable";
              const showItadPrice = Boolean(
                deals.bestPriceSource === "itad" && game.itad?.current
              );
              const primaryPriceStr =
                showItadPrice && game.itad?.current
                  ? formatPrice(game.itad.current.priceCents, game.itad.current.currency)
                  : steamPriceStr;
              const primaryOriginalPriceStr =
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
                primaryOriginalPriceStr ||
                  (showItadPrice ? (game.itad?.current?.cut ?? 0) > 0 : game.discountPct > 0)
              );
              const lowest = game.itad?.lowest;

              return (
                <Focusable
                  key={game.appId}
                  className={`dwb-card ${DCC_IGNORE_CLASS}`}
                  focusClassName="dwb-focused"
                  onOKActionDescription="Deals & Details"
                  onSecondaryActionDescription="Open Steam Store"
                  onSecondaryButton={() => openSteamStorePage(game.appId)}
                  onOptionsActionDescription={
                    onRequestRemoveFromWishlist ? "Remove from Wishlist" : undefined
                  }
                  onOptionsButton={
                    onRequestRemoveFromWishlist
                      ? () => onRequestRemoveFromWishlist(game)
                      : undefined
                  }
                  onActivate={() => onOpenDetails(game)}
                  onClick={() => onOpenDetails(game)}
                  {...({ "data-dcc-ignore": "true" } as Record<string, unknown>)}
                >
                  <div
                    className={`dwb-card-cover ${DCC_IGNORE_CLASS}`}
                    data-dcc-ignore="true"
                    style={{
                      position: "relative",
                      aspectRatio: "460 / 215",
                      backgroundColor: "#111720",
                      overflow: "hidden",
                    }}
                  >
                    <img
                      src={game.headerImage}
                      alt={game.name}
                      loading="lazy"
                      decoding="async"
                      style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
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
                      <span
                        style={{
                          maxWidth: "62%",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          backgroundColor: "rgba(12, 18, 26, 0.88)",
                          border: "1px solid rgba(102, 192, 244, 0.45)",
                          color: "#ffffff",
                          fontSize: "10.5px",
                          fontWeight: 700,
                          padding: "2px 7px",
                          borderRadius: "4px",
                        }}
                      >
                        {dateBadge}
                      </span>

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
                            fontSize: "10.5px",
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
                            <ItadIcon size={9} color="currentColor" />
                          ) : (
                            <FaSteam size={9} style={{ flexShrink: 0 }} />
                          )}
                          <span>-{deals.bestDiscountPct}%</span>
                        </span>
                      )}
                    </div>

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

                    <DeckCompatBadge
                      category={game.deckCategory}
                      controllerSupport={game.controllerSupport}
                    />
                  </div>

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
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "5px",
                          fontSize: "14px",
                          fontWeight: 800,
                          whiteSpace: "nowrap",
                          color: isDiscounted ? "#beee11" : "#ffffff",
                        }}
                      >
                        {showItadPrice ? (
                          <ItadIcon size={11} />
                        ) : (
                          <FaSteam size={11} color="#66c0f4" />
                        )}
                        <span>{primaryPriceStr}</span>
                        {primaryOriginalPriceStr && (
                          <span
                            style={{
                              fontSize: "11px",
                              fontWeight: 500,
                              color: "#76808c",
                              textDecoration: "line-through",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {primaryOriginalPriceStr}
                          </span>
                        )}
                      </span>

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
                          : "No reviews"}
                      </span>

                      {relativeAge && (
                        <span
                          style={{
                            color: "#9fd6f9",
                            fontWeight: 600,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {relativeAge}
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
                                padding: "1px 6px",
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
            })}
          </Focusable>
        ))
      )}
    </Focusable>
  );
});
