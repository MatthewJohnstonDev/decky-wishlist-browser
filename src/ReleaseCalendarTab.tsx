import React, { useMemo } from "react";
import { Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { FaSteam } from "react-icons/fa";
import { ItadIcon } from "./ItadIcon";
import { openSteamStorePage } from "./steamClient";
import type { CalendarSection, HltbDisplayMode, WishlistGame } from "./types";
import {
  chunkIntoRows,
  computeDealMetrics,
  formatCalendarDate,
  formatHltbPill,
  formatPrice,
  getDeckCompatInfo,
} from "./utils";

export type CalendarScope = "all" | "upcoming" | "recent";

interface ReleaseCalendarTabProps {
  sections: CalendarSection[];
  scope: CalendarScope;
  country: string;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  onOpenDetails: (game: WishlistGame) => void;
}

// Prevents decky-custom-cards from treating Release Calendar cards as Steam Library cards.
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

export const ReleaseCalendarTab: React.FC<ReleaseCalendarTabProps> = ({
  sections,
  scope,
  country,
  hltbDisplay,
  cardsPerRow,
  onOpenDetails,
}) => {
  const visibleSections = useMemo(() => {
    if (scope === "upcoming") {
      return sections.filter((sec) => sec.kind === "month" || sec.kind === "tba");
    }
    if (scope === "recent") {
      return sections.filter((sec) => sec.kind === "recent");
    }
    return sections;
  }, [sections, scope]);

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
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
          No recent or upcoming wishlist releases match this view.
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
