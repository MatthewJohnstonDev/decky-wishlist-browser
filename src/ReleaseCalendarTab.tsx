import React, { useMemo, useState } from "react";
import { DialogButtonPrimary, Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { FaCalendarAlt, FaExternalLinkAlt, FaSteam } from "react-icons/fa";
import { ItadIcon } from "./ItadIcon";
import { openPersonalCalendarWeb, openSteamStorePage } from "./steamClient";
import type { HltbDisplayMode, WishlistGame } from "./types";
import { uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  computeDealMetrics,
  formatCalendarDate,
  formatHltbPill,
  formatPrice,
  getDeckCompatInfo,
  groupWishlistCalendar,
} from "./utils";

interface ReleaseCalendarTabProps {
  games: WishlistGame[];
  nowEpochSec: number;
  country: string;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  onOpenDetails: (game: WishlistGame) => void;
}

type CalendarScope = "all" | "upcoming" | "recent";

// Prevents decky-custom-cards from treating Release Calendar cards as Steam Library cards.
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

export const ReleaseCalendarTab: React.FC<ReleaseCalendarTabProps> = ({
  games,
  nowEpochSec,
  country,
  hltbDisplay,
  cardsPerRow,
  onOpenDetails,
}) => {
  const [scope, setScope] = useState<CalendarScope>(() => uiStateCache.calendarScope);
  const [deckOnly, setDeckOnly] = useState<boolean>(() => uiStateCache.calendarDeckOnly);

  React.useEffect(() => {
    uiStateCache.calendarScope = scope;
  }, [scope]);

  React.useEffect(() => {
    uiStateCache.calendarDeckOnly = deckOnly;
  }, [deckOnly]);

  const filteredGames = useMemo(
    () => (deckOnly ? games.filter((g) => g.deckCategory >= 2) : games),
    [games, deckOnly]
  );

  const allSections = useMemo(
    () => groupWishlistCalendar(filteredGames, nowEpochSec),
    [filteredGames, nowEpochSec]
  );

  const visibleSections = useMemo(() => {
    if (scope === "upcoming") {
      return allSections.filter((sec) => sec.kind === "month" || sec.kind === "tba");
    }
    if (scope === "recent") {
      return allSections.filter((sec) => sec.kind === "recent");
    }
    return allSections;
  }, [allSections, scope]);

  const upcomingCount = allSections
    .filter((s) => s.kind === "month" || s.kind === "tba")
    .reduce((acc, s) => acc + s.items.length, 0);
  const recentCount = allSections
    .filter((s) => s.kind === "recent")
    .reduce((acc, s) => acc + s.items.length, 0);

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {/* Calendar Header & Steam Personal Calendar Shortcut */}
      <Focusable
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
          backgroundColor: "rgba(0,0,0,0.26)",
          borderRadius: "8px",
          padding: "10px 14px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "7px",
              fontSize: "14px",
              fontWeight: 700,
              marginRight: "6px",
            }}
          >
            <FaCalendarAlt color="#66c0f4" size={14} /> Wishlist Release Calendar
          </span>

          <Focusable
            className={`dwb-chip ${scope === "all" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setScope("all")}
            onClick={() => setScope("all")}
          >
            All ({recentCount + upcomingCount})
          </Focusable>

          <Focusable
            className={`dwb-chip ${scope === "upcoming" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setScope("upcoming")}
            onClick={() => setScope("upcoming")}
          >
            Upcoming ({upcomingCount})
          </Focusable>

          <Focusable
            className={`dwb-chip ${scope === "recent" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setScope("recent")}
            onClick={() => setScope("recent")}
          >
            Last 30 Days ({recentCount})
          </Focusable>

          <Focusable
            className={`dwb-chip ${deckOnly ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setDeckOnly((prev) => !prev)}
            onClick={() => setDeckOnly((prev) => !prev)}
          >
            Deck Verified+
          </Focusable>
        </div>

        <DialogButtonPrimary
          onClick={() => openPersonalCalendarWeb()}
          style={{
            width: "auto",
            padding: "8px 14px",
            display: "inline-flex",
            alignItems: "center",
            gap: "7px",
          }}
        >
          <FaExternalLinkAlt size={11} /> Open Steam Personal Calendar
        </DialogButtonPrimary>
      </Focusable>

      {visibleSections.length === 0 ? (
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
          No recent or upcoming wishlist releases match this filter. You can still browse Steam's
          full Personal Calendar using the button above.
        </div>
      ) : (
        visibleSections.map((section) => {
          const rows = chunkIntoRows(section.items, cardsPerRow);
          return (
            <div key={section.key} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ fontSize: "16px", fontWeight: 700, color: "#ffffff" }}>
                  {section.title}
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
                  {section.items.length}
                </span>
              </div>

              {rows.map((row, rowIdx) => (
                <Focusable
                  key={`${section.key}-row-${rowIdx}`}
                  flow-children="row"
                  navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                  style={{
                    display: "grid",
                    gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                    gap: "12px",
                  }}
                >
                  {row.map((game) => {
                    const deckInfo = getDeckCompatInfo(game.deckCategory);
                    const deals = computeDealMetrics(game);
                    const hltbText = formatHltbPill(game.hltb, hltbDisplay);
                    const dateBadge = formatCalendarDate(game.releaseDate, game.releaseText);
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

                    return (
                      <Focusable
                        key={game.appId}
                        className={`dwb-card ${DCC_IGNORE_CLASS}`}
                        focusClassName="dwb-focused"
                        onOKActionDescription="Deals & Details"
                        onSecondaryActionDescription="Open Steam Store"
                        onSecondaryButton={() => openSteamStorePage(game.appId)}
                        onActivate={() => onOpenDetails(game)}
                        onClick={() => onOpenDetails(game)}
                        {...({ "data-dcc-ignore": "true" } as Record<string, unknown>)}
                      >
                        <div
                          className={`dwb-card-cover ${DCC_IGNORE_CLASS}`}
                          data-dcc-ignore="true"
                          style={{ position: "relative", aspectRatio: "460 / 215", backgroundColor: "#111720" }}
                        >
                          <img
                            src={game.headerImage}
                            alt={game.name}
                            loading="lazy"
                            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                          />
                          <span
                            style={{
                              position: "absolute",
                              top: "8px",
                              left: "8px",
                              maxWidth: "62%",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              backgroundColor: "rgba(12, 18, 26, 0.88)",
                              border: "1px solid rgba(102, 192, 244, 0.45)",
                              color: "#ffffff",
                              fontSize: "11px",
                              fontWeight: 700,
                              padding: "2px 8px",
                              borderRadius: "5px",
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
                                position: "absolute",
                                top: "8px",
                                right: "8px",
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
                          <span
                            style={{
                              position: "absolute",
                              bottom: "8px",
                              left: "8px",
                              backgroundColor: "rgba(12, 17, 23, 0.88)",
                              color: deckInfo.color,
                              border: `1px solid ${deckInfo.color}`,
                              fontSize: "11px",
                              fontWeight: 700,
                              padding: "2px 7px",
                              borderRadius: "4px",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {deckInfo.shortLabel}
                          </span>
                        </div>

                        <div
                          style={{
                            padding: "10px 12px",
                            display: "flex",
                            flexDirection: "column",
                            gap: "6px",
                            minWidth: 0,
                          }}
                        >
                          <div
                            style={{
                              fontSize: "14px",
                              fontWeight: 700,
                              color: "#ffffff",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {game.name}
                          </div>

                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              rowGap: "4px",
                              columnGap: "8px",
                              fontSize: "12px",
                              minWidth: 0,
                            }}
                          >
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "5px",
                                fontWeight: 700,
                                whiteSpace: "nowrap",
                                color: isDiscounted ? "#beee11" : "#c6d4df",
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
                            {hltbText && (
                              <span
                                style={{
                                  backgroundColor: "rgba(102, 192, 244, 0.16)",
                                  color: "#9fd6f9",
                                  padding: "1px 6px",
                                  borderRadius: "4px",
                                  fontSize: "11px",
                                  fontWeight: 600,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                ⏱ {hltbText}
                              </span>
                            )}
                          </div>
                        </div>
                      </Focusable>
                    );
                  })}
                </Focusable>
              ))}
            </div>
          );
        })
      )}
    </Focusable>
  );
};
