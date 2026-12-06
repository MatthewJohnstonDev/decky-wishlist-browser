import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call } from "@decky/api";
import { DialogButton, Focusable, NavEntryPositionPreferences, Spinner } from "@decky/ui";
import { FaExternalLinkAlt, FaFire, FaSteam } from "react-icons/fa";
import { ItadIcon } from "./ItadIcon";
import {
  focusGamepadElement,
  isAppExcludedInClient,
  openSteamStorePage,
  readClientExcludedAppIds,
} from "./steamClient";
import type {
  HltbDisplayMode,
  HotDealsResponse,
  HotDealsSortMode,
  WishlistGame,
  WishlistSettings,
} from "./types";
import { uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  computeDealMetrics,
  computeLoadMoreScrollTop,
  formatHltbPill,
  formatPrice,
  formatReviewCount,
  getDeckCompatInfo,
  getMetacriticColor,
  getReviewColor,
} from "./utils";

const HOT_DEALS_PAGE_LIMIT = 100;
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

interface HotDealsTabProps {
  wishlistAppIds: number[];
  country: string;
  settings: WishlistSettings;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  refreshNonce: number;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onOpenDetails: (game: WishlistGame) => void;
}

const SORT_CHIPS: { mode: HotDealsSortMode; label: string }[] = [
  { mode: "hot", label: "Hottest" },
  { mode: "popular", label: "Popular" },
  { mode: "waitlisted", label: "Waitlisted" },
  { mode: "cut", label: "Biggest Cut" },
  { mode: "price", label: "Lowest Price" },
];

export const HotDealsTab: React.FC<HotDealsTabProps> = ({
  wishlistAppIds,
  country,
  settings,
  hltbDisplay,
  cardsPerRow,
  refreshNonce,
  scrollContainerRef,
  onOpenDetails,
}) => {
  const [sortMode, setSortMode] = useState<HotDealsSortMode>(() => uiStateCache.hotDealsSort);
  const [deckOnly, setDeckOnly] = useState<boolean>(() => uiStateCache.hotDealsDeckOnly);
  const [historicalLowOnly, setHistoricalLowOnly] = useState<boolean>(
    () => uiStateCache.hotDealsHistoricalLowOnly
  );
  const [items, setItems] = useState<WishlistGame[]>(() => uiStateCache.hotDealsItems);
  const [nextOffset, setNextOffset] = useState<number>(() => uiStateCache.hotDealsNextOffset);
  const [hasMore, setHasMore] = useState<boolean>(() => uiStateCache.hotDealsHasMore);
  const [excludedCount, setExcludedCount] = useState<number>(
    () => uiStateCache.hotDealsExcludedCount
  );
  const [loading, setLoading] = useState<boolean>(() => uiStateCache.hotDealsItems.length === 0);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [needsItadKey, setNeedsItadKey] = useState<boolean>(false);

  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const pendingLoadMoreRef = useRef<{
    prevCount: number;
    savedScrollTop: number;
  } | null>(null);
  const fetchGenRef = useRef(0);
  const prevRefreshNonceRef = useRef(refreshNonce);

  const wishlistIdSet = useMemo(() => new Set(wishlistAppIds), [wishlistAppIds]);

  const requestKey = useMemo(
    () =>
      JSON.stringify([
        country,
        sortMode,
        settings.itadApiKey ? "key" : "nokey",
        [...settings.itadShops].sort((a, b) => a - b),
        settings.itadDrmFilter,
        wishlistAppIds.length,
      ]),
    [
      country,
      sortMode,
      settings.itadApiKey,
      settings.itadShops,
      settings.itadDrmFilter,
      wishlistAppIds.length,
    ]
  );

  useEffect(() => {
    uiStateCache.hotDealsSort = sortMode;
  }, [sortMode]);

  useEffect(() => {
    uiStateCache.hotDealsDeckOnly = deckOnly;
  }, [deckOnly]);

  useEffect(() => {
    uiStateCache.hotDealsHistoricalLowOnly = historicalLowOnly;
  }, [historicalLowOnly]);

  const fetchDealsPage = useCallback(
    async (opts: { offset: number; append: boolean; forceRefresh: boolean }) => {
      const gen = ++fetchGenRef.current;
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setStatusMessage(null);
        setNeedsItadKey(false);
      }

      try {
        const excludedIds = readClientExcludedAppIds(wishlistAppIds);
        const excludedSet = new Set(excludedIds);

        const resp = await call<
          [string, number[], HotDealsSortMode, number, number, boolean],
          HotDealsResponse
        >(
          "get_hot_deals",
          country,
          excludedIds,
          sortMode,
          opts.offset,
          HOT_DEALS_PAGE_LIMIT,
          opts.forceRefresh
        );
        if (gen !== fetchGenRef.current) return;

        if (resp.status === "no_itad_key") {
          setNeedsItadKey(true);
          setStatusMessage(
            resp.message ||
              "Add a free IsThereAnyDeal API key in Quick Access Menu → Wishlist Browser → Settings to browse Hot Deals."
          );
          if (!opts.append) {
            setItems([]);
            uiStateCache.hotDealsItems = [];
            uiStateCache.hotDealsRequestKey = null;
          }
          return;
        }

        if (resp.status !== "ok") {
          setStatusMessage(resp.message || resp.itadError || "Could not load Hot Deals.");
          if (!opts.append) {
            setItems([]);
          }
          return;
        }

        let extraClientExcluded = 0;
        const cleanPage = (resp.items || []).filter((g) => {
          if (isAppExcludedInClient(g.appId, excludedSet)) {
            extraClientExcluded += 1;
            return false;
          }
          return true;
        });

        const totalExcludedForPage = (resp.excludedCount || 0) + extraClientExcluded;
        if (opts.append) {
          setItems((prev) => {
            const seen = new Set(prev.map((g) => g.appId));
            const merged = [...prev, ...cleanPage.filter((g) => !seen.has(g.appId))];
            uiStateCache.hotDealsItems = merged;
            return merged;
          });
          setExcludedCount((prev) => {
            const next = prev + totalExcludedForPage;
            uiStateCache.hotDealsExcludedCount = next;
            return next;
          });
        } else {
          setItems(cleanPage);
          uiStateCache.hotDealsItems = cleanPage;
          setExcludedCount(totalExcludedForPage);
          uiStateCache.hotDealsExcludedCount = totalExcludedForPage;
        }

        setNextOffset(resp.nextOffset);
        setHasMore(Boolean(resp.hasMore));
        uiStateCache.hotDealsNextOffset = resp.nextOffset;
        uiStateCache.hotDealsHasMore = Boolean(resp.hasMore);
        uiStateCache.hotDealsFetchedAt = Date.now();
        uiStateCache.hotDealsRequestKey = requestKey;
        setStatusMessage(null);
      } catch (err) {
        if (gen !== fetchGenRef.current) return;
        setStatusMessage(`Failed to load Hot Deals: ${String(err)}`);
      } finally {
        if (gen === fetchGenRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [country, sortMode, wishlistAppIds, requestKey]
  );

  useEffect(() => {
    const force = prevRefreshNonceRef.current !== refreshNonce;
    prevRefreshNonceRef.current = refreshNonce;

    if (
      !force &&
      uiStateCache.hotDealsRequestKey === requestKey &&
      uiStateCache.hotDealsItems.length > 0 &&
      Date.now() - uiStateCache.hotDealsFetchedAt < 5 * 60 * 1000
    ) {
      setItems(uiStateCache.hotDealsItems);
      setNextOffset(uiStateCache.hotDealsNextOffset);
      setHasMore(uiStateCache.hotDealsHasMore);
      setExcludedCount(uiStateCache.hotDealsExcludedCount);
      setLoading(false);
      return;
    }

    fetchDealsPage({ offset: 0, append: false, forceRefresh: force });
  }, [fetchDealsPage, requestKey, refreshNonce]);

  const visibleDeals = useMemo(() => {
    return items.filter((game) => {
      if (isAppExcludedInClient(game.appId, wishlistIdSet)) {
        return false;
      }
      if (deckOnly && game.deckCategory < 2) {
        return false;
      }
      if (historicalLowOnly) {
        const deals = computeDealMetrics(game);
        if (!deals.isHistoricalLow && !deals.isNearHistoricalLow) {
          return false;
        }
      }
      return true;
    });
  }, [items, wishlistIdSet, deckOnly, historicalLowOnly]);

  const rows = useMemo(
    () => chunkIntoRows(visibleDeals, cardsPerRow),
    [visibleDeals, cardsPerRow]
  );

  // Preserve viewport and focus the first newly appended card after Load More Deals.
  useLayoutEffect(() => {
    const pending = pendingLoadMoreRef.current;
    if (!pending) return;
    if (visibleDeals.length <= pending.prevCount) return;

    pendingLoadMoreRef.current = null;
    const container = scrollContainerRef.current;
    const targetAppId = visibleDeals[pending.prevCount]?.appId ?? null;

    const getDesiredScrollTop = (cardEl: HTMLDivElement | null): number => {
      if (!container || !cardEl) return pending.savedScrollTop;
      const containerRect = container.getBoundingClientRect();
      const cardRect = cardEl.getBoundingClientRect();
      const cardTop = cardRect.top - containerRect.top + container.scrollTop;
      const cardBottom = cardTop + cardRect.height;
      return computeLoadMoreScrollTop(
        pending.savedScrollTop,
        container.clientHeight,
        cardTop,
        cardBottom
      );
    };

    const isCardFocused = (cardEl: HTMLDivElement | null): boolean =>
      Boolean(
        cardEl &&
          (cardEl.classList.contains("gpfocus") ||
            cardEl.classList.contains("dwb-focused") ||
            cardEl.ownerDocument?.activeElement === cardEl)
      );

    const alignToFirstNewCard = () => {
      const cardEl = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
      const navHandle = targetAppId !== null ? cardNavRefs.current.get(targetAppId) ?? null : null;
      if (container) container.scrollTop = pending.savedScrollTop;
      if (cardEl || navHandle) focusGamepadElement(navHandle, cardEl);
      if (container) {
        const nextTop = getDesiredScrollTop(cardEl);
        container.scrollTop = nextTop;
        uiStateCache.scrollTop = nextTop;
      }
    };

    alignToFirstNewCard();

    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      const el = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
      const desired = getDesiredScrollTop(el);
      if (!isCardFocused(el) || (container && Math.abs(container.scrollTop - desired) > 8)) {
        alignToFirstNewCard();
      }
      frame2 = window.requestAnimationFrame(() => {
        const el2 = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
        const desired2 = getDesiredScrollTop(el2);
        if (!isCardFocused(el2) || (container && Math.abs(container.scrollTop - desired2) > 8)) {
          alignToFirstNewCard();
        }
      });
    });

    return () => {
      window.cancelAnimationFrame(frame1);
      if (frame2) window.cancelAnimationFrame(frame2);
    };
  }, [visibleDeals, scrollContainerRef]);

  const handleLoadMoreDeals = () => {
    if (loadingMore || !hasMore) return;
    const container = scrollContainerRef.current;
    const savedScrollTop = container ? container.scrollTop : uiStateCache.scrollTop;
    pendingLoadMoreRef.current = {
      prevCount: visibleDeals.length,
      savedScrollTop,
    };
    const activeEl = container?.ownerDocument?.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== container?.ownerDocument?.body) {
      activeEl.blur?.();
    }
    fetchDealsPage({ offset: nextOffset, append: true, forceRefresh: false });
  };

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {/* Toolbar */}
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
          borderRadius: "10px",
          padding: "10px 14px",
          border: "1px solid rgba(255,255,255,0.06)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              fontSize: "13.5px",
              fontWeight: 700,
              marginRight: "4px",
            }}
          >
            <FaFire color="#ff9838" size={13} /> ITAD Hot Deals
          </span>

          {SORT_CHIPS.map((chip) => (
            <Focusable
              key={chip.mode}
              className={`dwb-chip ${sortMode === chip.mode ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => setSortMode(chip.mode)}
              onClick={() => setSortMode(chip.mode)}
            >
              {chip.label}
            </Focusable>
          ))}

          <Focusable
            className={`dwb-chip ${historicalLowOnly ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setHistoricalLowOnly((prev) => !prev)}
            onClick={() => setHistoricalLowOnly((prev) => !prev)}
          >
            ★ Historical Low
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

        {!loading && !needsItadKey && (
          <span style={{ fontSize: "12px", color: "#9eb4c8", whiteSpace: "nowrap" }}>
            {visibleDeals.length} deal{visibleDeals.length === 1 ? "" : "s"}
            {excludedCount > 0 ? ` · ${excludedCount} owned/ignored/wishlisted hidden` : ""}
          </span>
        )}
      </Focusable>

      {loading ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "80px 20px",
            gap: "14px",
            color: "#c6d4df",
          }}
        >
          <Spinner style={{ width: "36px", height: "36px" }} />
          <div style={{ fontSize: "15px" }}>Loading IsThereAnyDeal Hot Deals...</div>
        </div>
      ) : needsItadKey || statusMessage ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "10px",
            padding: "28px",
            maxWidth: "600px",
            margin: "32px auto",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
            {needsItadKey ? "IsThereAnyDeal API Key Required" : "Hot Deals Unavailable"}
          </div>
          <div style={{ fontSize: "13px", color: "#c6d4df", lineHeight: 1.5, marginBottom: "16px" }}>
            {statusMessage}
          </div>
          {!needsItadKey && (
            <DialogButton
              onClick={() => fetchDealsPage({ offset: 0, append: false, forceRefresh: true })}
              style={{ width: "auto", padding: "8px 18px" }}
            >
              Retry
            </DialogButton>
          )}
        </div>
      ) : visibleDeals.length === 0 ? (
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
          No hot deals match the current filters after hiding owned, ignored, and wishlisted games.
          {hasMore && (
            <div style={{ marginTop: "14px" }}>
              <DialogButton
                onClick={handleLoadMoreDeals}
                disabled={loadingMore}
                style={{ width: "auto", padding: "8px 18px" }}
              >
                {loadingMore ? "Loading..." : "Load More Deals"}
              </DialogButton>
            </div>
          )}
        </div>
      ) : (
        <>
          {rows.map((rowGames, rowIdx) => (
            <Focusable
              key={`hot-row-${rowIdx}`}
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
                const steamPriceStr = game.isFree
                  ? "Free"
                  : formatPrice(game.priceCents, country, game.formattedPrice) ||
                    "Price unavailable";
                const showItadPrice = Boolean(
                  deals.bestPriceSource === "itad" && game.itad?.current
                );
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

                return (
                  <Focusable
                    key={game.appId}
                    ref={(el) => {
                      if (el) cardElementRefs.current.set(game.appId, el);
                      else cardElementRefs.current.delete(game.appId);
                    }}
                    className={`dwb-card ${DCC_IGNORE_CLASS}`}
                    focusClassName="dwb-focused"
                    onOKActionDescription="Deals & Details"
                    onSecondaryActionDescription="Open Steam Store"
                    onSecondaryButton={() => openSteamStorePage(game.appId)}
                    onActivate={() => onOpenDetails(game)}
                    onClick={() => onOpenDetails(game)}
                    {...({
                      "data-dcc-ignore": "true",
                      navRef: (handle: any) => {
                        if (handle) cardNavRefs.current.set(game.appId, handle);
                        else cardNavRefs.current.delete(game.appId);
                      },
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

                      {game.deckCategory > 0 && (
                        <span
                          style={{
                            position: "absolute",
                            bottom: "8px",
                            left: "8px",
                            backgroundColor: "rgba(11, 17, 23, 0.88)",
                            color: deck.color,
                            border: `1px solid ${deck.color}`,
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: "4px",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {deck.shortLabel}
                        </span>
                      )}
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

                      {/* Footer Metadata */}
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          rowGap: "5px",
                          columnGap: "8px",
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

                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: "5px",
                            minWidth: 0,
                          }}
                        >
                          {game.metacriticScore !== null && game.metacriticScore !== undefined && (
                            <span
                              style={{
                                backgroundColor: "rgba(0, 0, 0, 0.35)",
                                color: getMetacriticColor(game.metacriticScore),
                                border: `1px solid ${getMetacriticColor(game.metacriticScore)}`,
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
                          <span
                            onClick={(e) => {
                              e.stopPropagation();
                              openSteamStorePage(game.appId);
                            }}
                            style={{ color: "#8f98a0", display: "inline-flex", flexShrink: 0 }}
                            title="Steam Store"
                          >
                            <FaExternalLinkAlt size={10} />
                          </span>
                        </div>
                      </div>
                    </div>
                  </Focusable>
                );
              })}
            </Focusable>
          ))}

          {hasMore && (
            <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
              <DialogButton
                disabled={loadingMore}
                onClick={handleLoadMoreDeals}
                style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
              >
                {loadingMore ? "Loading More Deals..." : "Load More Deals"}
              </DialogButton>
            </Focusable>
          )}
        </>
      )}
    </Focusable>
  );
};
