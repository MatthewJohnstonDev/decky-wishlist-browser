import React, { useCallback, useEffect, useMemo, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  DialogButton,
  Focusable,
  NavEntryPositionPreferences,
  Spinner,
} from "@decky/ui";
import {
  FaCheck,
  FaCompass,
  FaExternalLinkAlt,
  FaSteam,
  FaSync,
  FaTag,
} from "react-icons/fa";
import {
  openDiscoveryQueueWeb,
  openSteamStorePage,
  readClientOwnedAppIds,
  readSteamWebApiToken,
  tryClientAddToWishlist,
  tryClientFetchDiscoveryQueue,
} from "./steamClient";
import type {
  DiscoveryQueueResponse,
  HltbDisplayMode,
  WishlistGame,
} from "./types";
import { uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  computeDealMetrics,
  formatHltbPill,
  formatPrice,
  formatReviewCount,
  getDeckCompatInfo,
  getReviewColor,
  getTopWishlistTags,
} from "./utils";

interface DiscoveryQueueTabProps {
  wishlistGames: WishlistGame[];
  country: string;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  wishlistedIds: Set<number>;
  onOpenDetails: (game: WishlistGame) => void;
  onWishlisted: (appId: number) => void;
}

interface RecommendedGridResponse {
  status: "ok" | "error";
  source: "wishlist_recs";
  matchedTags?: string[];
  items: WishlistGame[];
  totalInQueue: number;
  country: string;
  itadConfigured: boolean;
  message: string | null;
}

export const DiscoveryQueueTab: React.FC<DiscoveryQueueTabProps> = ({
  wishlistGames,
  country,
  hltbDisplay,
  cardsPerRow,
  wishlistedIds,
  onOpenDetails,
  onWishlisted,
}) => {
  const [items, setItems] = useState<WishlistGame[]>(() => uiStateCache.discoveryItems);
  const [source, setSource] = useState<"steam_queue" | "wishlist_recs" | null>(
    () => uiStateCache.discoverySource
  );
  const [subtitle, setSubtitle] = useState<string | null>(() => uiStateCache.discoverySubtitle);
  const [deckOnly, setDeckOnly] = useState<boolean>(() => uiStateCache.discoveryDeckOnly);
  const [onSaleOnly, setOnSaleOnly] = useState<boolean>(() => uiStateCache.discoveryOnSaleOnly);
  const [loading, setLoading] = useState<boolean>(
    () => uiStateCache.discoveryItems.length === 0
  );
  const [working, setWorking] = useState(false);

  const loadGrid = useCallback(
    async (advanceBatch: boolean = false) => {
      setLoading(true);
      try {
        // 1. Try Steam Gaming Mode's native Discovery Queue webpack/CM service
        const clientIds = await tryClientFetchDiscoveryQueue(country, advanceBatch);
        if (clientIds && clientIds.length > 0) {
          const enriched = await call<[number[], string], DiscoveryQueueResponse>(
            "enrich_app_ids",
            clientIds,
            country
          );
          if (enriched?.items && enriched.items.length > 0) {
            uiStateCache.discoveryItems = enriched.items;
            uiStateCache.discoverySource = "steam_queue";
            uiStateCache.discoverySubtitle = "Live Steam Discovery Queue";
            setItems(enriched.items);
            setSource("steam_queue");
            setSubtitle("Live Steam Discovery Queue");
            return;
          }
        }

        // 2. Try direct IStoreService/GetDiscoveryQueue if a WebAPI token is exposed
        const token = await readSteamWebApiToken();
        if (token) {
          const res = await call<[string, string, boolean], DiscoveryQueueResponse>(
            "get_discovery_queue",
            token,
            country,
            advanceBatch
          );
          if (res?.status === "ok" && res.items.length > 0) {
            uiStateCache.discoveryItems = res.items;
            uiStateCache.discoverySource = "steam_queue";
            uiStateCache.discoverySubtitle = "Live Steam Discovery Queue";
            setItems(res.items);
            setSource("steam_queue");
            setSubtitle("Live Steam Discovery Queue");
            return;
          }
        }

        // 3. Automatic public Wishlist-taste-matched Steam Store Discovery Grid fallback
        const nextOffset = advanceBatch ? uiStateCache.discoveryOffset + 12 : uiStateCache.discoveryOffset;
        uiStateCache.discoveryOffset = nextOffset;
        const topTags = getTopWishlistTags(wishlistGames, 6);
        const excludeIds = Array.from(
          new Set([...Array.from(wishlistedIds), ...readClientOwnedAppIds()])
        );
        const recs = await call<
          [string[], number[], string, number, number],
          RecommendedGridResponse
        >("get_recommended_discovery_grid", topTags, excludeIds, country, nextOffset, 12);

        const recItems = recs?.items ?? [];
        const matched = recs?.matchedTags ?? [];
        const label =
          matched.length > 0
            ? `Matched to your Wishlist: ${matched.join(" + ")}`
            : "Popular Steam Store Picks & Specials";

        uiStateCache.discoveryItems = recItems;
        uiStateCache.discoverySource = "wishlist_recs";
        uiStateCache.discoverySubtitle = label;
        setItems(recItems);
        setSource("wishlist_recs");
        setSubtitle(label);
      } catch (err) {
        toaster.toast({
          title: "Wishlist Browser",
          body: `Discovery load warning: ${String(err)}`,
        });
      } finally {
        setLoading(false);
      }
    },
    [country, wishlistGames, wishlistedIds]
  );

  useEffect(() => {
    if (uiStateCache.discoveryItems.length === 0) {
      loadGrid(false);
    }
  }, [loadGrid]);

  useEffect(() => {
    uiStateCache.discoveryDeckOnly = deckOnly;
  }, [deckOnly]);

  useEffect(() => {
    uiStateCache.discoveryOnSaleOnly = onSaleOnly;
  }, [onSaleOnly]);

  const handleAddToWishlist = async (game: WishlistGame) => {
    if (working || wishlistedIds.has(game.appId)) return;
    setWorking(true);
    try {
      const viaClient = await tryClientAddToWishlist(game.appId);
      if (viaClient) {
        onWishlisted(game.appId);
        toaster.toast({
          title: "Wishlist Browser",
          body: `Added ${game.name} to your Steam Wishlist.`,
        });
        return;
      }

      const token = await readSteamWebApiToken();
      if (token) {
        const res = await call<[string, number], { ok: boolean; message?: string }>(
          "add_to_wishlist",
          token,
          game.appId
        );
        if (res?.ok) {
          onWishlisted(game.appId);
          toaster.toast({
            title: "Wishlist Browser",
            body: `Added ${game.name} to your Steam Wishlist.`,
          });
          return;
        }
      }

      toaster.toast({
        title: "Wishlist Browser",
        body: "Opening Steam Store to wishlist this game.",
      });
      openSteamStorePage(game.appId);
    } finally {
      setWorking(false);
    }
  };

  const filteredItems = useMemo(
    () =>
      items.filter((game) => {
        if (deckOnly && game.deckCategory < 2) return false;
        if (onSaleOnly && computeDealMetrics(game).bestDiscountPct <= 0) return false;
        return true;
      }),
    [items, deckOnly, onSaleOnly]
  );

  const rows = useMemo(
    () => chunkIntoRows(filteredItems, cardsPerRow),
    [filteredItems, cardsPerRow]
  );

  if (loading) {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "70px 20px",
          gap: "12px",
          color: "#c6d4df",
        }}
      >
        <Spinner style={{ width: "34px", height: "34px" }} />
        <div style={{ fontSize: "15px", fontWeight: 600 }}>Building Discovery Grid...</div>
      </div>
    );
  }

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "14px" }}
    >
      {/* Top Toolbar */}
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
              marginRight: "4px",
            }}
          >
            <FaCompass color="#66c0f4" size={15} />
            {source === "steam_queue" ? "Steam Discovery Queue" : "Discovery Grid"}
          </span>

          {subtitle && (
            <span
              style={{
                fontSize: "11px",
                color: "#c6d4df",
                backgroundColor: "rgba(255,255,255,0.07)",
                padding: "3px 9px",
                borderRadius: "999px",
              }}
            >
              {subtitle}
            </span>
          )}

          <Focusable
            className={`dwb-chip ${onSaleOnly ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setOnSaleOnly((p) => !p)}
            onClick={() => setOnSaleOnly((p) => !p)}
          >
            <FaTag size={10} /> On Sale
          </Focusable>

          <Focusable
            className={`dwb-chip ${deckOnly ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setDeckOnly((p) => !p)}
            onClick={() => setDeckOnly((p) => !p)}
          >
            Deck Verified+
          </Focusable>
        </div>

        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <DialogButton
            onClick={() => loadGrid(true)}
            disabled={loading || working}
            style={{
              width: "auto",
              padding: "7px 14px",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <FaSync size={11} /> New Batch
          </DialogButton>

          <DialogButton
            onClick={() => openDiscoveryQueueWeb()}
            style={{
              width: "auto",
              padding: "7px 14px",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <FaExternalLinkAlt size={11} /> Steam Queue Web
          </DialogButton>
        </div>
      </Focusable>

      {filteredItems.length === 0 ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.09)",
            borderRadius: "10px",
            padding: "28px 20px",
            textAlign: "center",
            color: "#c6d4df",
          }}
        >
          No Discovery games matched the current quick filters. Try clearing filters or clicking{" "}
          <strong>New Batch</strong>.
        </div>
      ) : (
        rows.map((rowGames, rowIdx) => (
          <Focusable
            key={`dq-row-${rowIdx}`}
            flow-children="row"
            navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
              gap: "16px",
            }}
          >
            {rowGames.map((game) => {
              const deck = getDeckCompatInfo(game.deckCategory);
              const deals = computeDealMetrics(game);
              const hltbText = formatHltbPill(game.hltb, hltbDisplay);
              const isWishlisted = wishlistedIds.has(game.appId);
              const steamPriceStr = game.isFree
                ? "Free"
                : formatPrice(game.priceCents, country, game.formattedPrice) ||
                  (game.isComingSoon ? game.releaseText || "Coming Soon" : "TBA");
              const lowest = game.itad?.lowest;

              return (
                <Focusable
                  key={game.appId}
                  className="dwb-card"
                  focusClassName="dwb-focused"
                  onOKActionDescription="Deals & Details"
                  onSecondaryActionDescription="Open Steam Store"
                  onSecondaryButton={() => openSteamStorePage(game.appId)}
                  onOptionsActionDescription={isWishlisted ? "Wishlisted" : "Add to Wishlist"}
                  onOptionsButton={() => handleAddToWishlist(game)}
                  onActivate={() => onOpenDetails(game)}
                  onClick={() => onOpenDetails(game)}
                >
                  {/* Cover Image */}
                  <div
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
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                        display: "block",
                      }}
                    />

                    {game.deckCategory > 0 && (
                      <span
                        style={{
                          position: "absolute",
                          top: "8px",
                          left: "8px",
                          backgroundColor: "rgba(11, 17, 23, 0.86)",
                          color: deck.color,
                          border: `1px solid ${deck.color}`,
                          fontSize: "10px",
                          fontWeight: 700,
                          padding: "2px 6px",
                          borderRadius: "4px",
                        }}
                      >
                        {deck.shortLabel}
                      </span>
                    )}

                    <div
                      style={{
                        position: "absolute",
                        top: "8px",
                        right: "8px",
                        display: "flex",
                        gap: "4px",
                        alignItems: "center",
                      }}
                    >
                      {deals.isHistoricalLow && (
                        <span
                          style={{
                            backgroundColor: "#ffd75e",
                            color: "#1a1400",
                            fontSize: "10px",
                            fontWeight: 800,
                            padding: "2px 6px",
                            borderRadius: "4px",
                          }}
                        >
                          ★ ALL-TIME LOW
                        </span>
                      )}
                      {deals.bestDiscountPct > 0 && (
                        <span
                          style={{
                            backgroundColor:
                              deals.bestDiscountSource === "itad" ? "#1d5e45" : "#4c6b22",
                            color:
                              deals.bestDiscountSource === "itad" ? "#a6ff7a" : "#beee11",
                            border:
                              deals.bestDiscountSource === "itad"
                                ? "1px solid rgba(166, 255, 122, 0.45)"
                                : "none",
                            fontSize: "11px",
                            fontWeight: 800,
                            padding: "2px 6px",
                            borderRadius: "4px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                          }}
                        >
                          {deals.bestDiscountSource === "itad" ? (
                            <FaTag size={9} />
                          ) : (
                            <FaSteam size={10} />
                          )}
                          -{deals.bestDiscountPct}%
                          {deals.bestDiscountSource === "itad"
                            ? ` ${deals.bestDiscountShopName}`
                            : ""}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Body */}
                  <div
                    style={{
                      padding: "10px 12px 12px",
                      display: "flex",
                      flexDirection: "column",
                      gap: "6px",
                      flex: 1,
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

                    {/* Lowest-First Price Block */}
                    <div>
                      {deals.bestPriceSource === "itad" && game.itad?.current ? (
                        <>
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "baseline",
                              gap: "8px",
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
                              <FaTag size={11} color="#a6ff7a" style={{ flexShrink: 0 }} />
                              <span style={{ fontSize: "15px", fontWeight: 800, color: "#beee11" }}>
                                {formatPrice(
                                  game.itad.current.priceCents,
                                  game.itad.current.currency
                                )}
                              </span>
                              <span
                                style={{
                                  fontSize: "11px",
                                  fontWeight: 600,
                                  color: "#a6ff7a",
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {game.itad.current.shopName}
                              </span>
                            </div>

                            {lowest && lowest.priceCents !== null && (
                              <span style={{ fontSize: "11px", color: "#8f98a0", flexShrink: 0 }}>
                                Low: {formatPrice(lowest.priceCents, lowest.currency)}
                              </span>
                            )}
                          </div>

                          <div
                            style={{
                              marginTop: "3px",
                              display: "flex",
                              alignItems: "center",
                              gap: "5px",
                              fontSize: "11px",
                              color: "#9eb4c8",
                            }}
                          >
                            <FaSteam size={11} color="#66c0f4" style={{ flexShrink: 0 }} />
                            <span style={{ fontWeight: 600 }}>{steamPriceStr}</span>
                            {game.discountPct > 0 && (
                              <span style={{ color: "#beee11", fontWeight: 700 }}>
                                (-{game.discountPct}%)
                              </span>
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "baseline",
                              gap: "8px",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: "5px" }}>
                              <FaSteam size={12} color="#66c0f4" style={{ flexShrink: 0 }} />
                              <span style={{ fontSize: "15px", fontWeight: 800, color: "#ffffff" }}>
                                {steamPriceStr}
                              </span>
                            </div>

                            {lowest && lowest.priceCents !== null && (
                              <span style={{ fontSize: "11px", color: "#8f98a0", flexShrink: 0 }}>
                                Low: {formatPrice(lowest.priceCents, lowest.currency)}
                              </span>
                            )}
                          </div>

                          {deals.hasDistinctItadDeal && game.itad?.current && (
                            <div
                              style={{
                                marginTop: "3px",
                                display: "flex",
                                alignItems: "center",
                                gap: "5px",
                                fontSize: "11px",
                                color: "#9eb4c8",
                              }}
                            >
                              <FaTag size={10} color="#a4d007" style={{ flexShrink: 0 }} />
                              <span>
                                {game.itad.current.shopName}:{" "}
                                <strong style={{ color: "#c6d4df" }}>
                                  {formatPrice(
                                    game.itad.current.priceCents,
                                    game.itad.current.currency
                                  )}
                                </strong>
                                {game.itad.current.cut > 0
                                  ? ` (-${game.itad.current.cut}%)`
                                  : ""}
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {/* Footer: Reviews + HLTB + Wishlisted */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "6px",
                        fontSize: "11px",
                        borderTop: "1px solid rgba(255,255,255,0.06)",
                        paddingTop: "6px",
                      }}
                    >
                      <span
                        style={{
                          color: getReviewColor(game.reviewPercent),
                          fontWeight: 600,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {game.reviewPercent !== null
                          ? `${game.reviewPercent}% (${formatReviewCount(game.reviewCount)})`
                          : game.tags.slice(0, 2).join(", ") || "Steam Store"}
                      </span>

                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                        {isWishlisted && (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "3px",
                              color: "#59bf40",
                              fontWeight: 700,
                            }}
                          >
                            <FaCheck size={9} /> Wishlisted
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
                            }}
                          >
                            ⏱ {hltbText}
                          </span>
                        )}
                      </div>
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
};
