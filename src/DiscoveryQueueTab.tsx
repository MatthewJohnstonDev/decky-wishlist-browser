import React, { useCallback, useEffect, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  DialogButton,
  DialogButtonPrimary,
  Focusable,
  NavEntryPositionPreferences,
  Spinner,
} from "@decky/ui";
import {
  FaCheck,
  FaCompass,
  FaExternalLinkAlt,
  FaForward,
  FaHeart,
  FaSteam,
  FaSync,
  FaTag,
} from "react-icons/fa";
import {
  openDiscoveryQueueWeb,
  openSteamStorePage,
  readSteamWebApiToken,
  tryClientAddToWishlist,
} from "./steamClient";
import type {
  DiscoveryQueueResponse,
  HltbData,
  HltbDisplayMode,
  WishlistGame,
} from "./types";
import {
  computeDealMetrics,
  formatHltbPill,
  formatPrice,
  formatReviewCount,
  getDeckCompatInfo,
  getReviewColor,
} from "./utils";

interface DiscoveryQueueTabProps {
  country: string;
  hltbDisplay: HltbDisplayMode;
  wishlistedIds: Set<number>;
  onOpenDetails: (game: WishlistGame) => void;
  onWishlisted: (appId: number) => void;
}

export const DiscoveryQueueTab: React.FC<DiscoveryQueueTabProps> = ({
  country,
  hltbDisplay,
  wishlistedIds,
  onOpenDetails,
  onWishlisted,
}) => {
  const [queueResp, setQueueResp] = useState<DiscoveryQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [hltbMap, setHltbMap] = useState<Record<number, HltbData>>({});

  const loadQueue = useCallback(
    async (rebuild: boolean = false) => {
      setLoading(true);
      setCompleted(false);
      setActiveIdx(0);
      try {
        const token = await readSteamWebApiToken();
        const res = await call<[string, string, boolean], DiscoveryQueueResponse>(
          "get_discovery_queue",
          token,
          country,
          rebuild
        );
        setQueueResp(res);
      } catch (err) {
        setQueueResp({
          status: "error",
          items: [],
          totalInQueue: 0,
          country,
          itadConfigured: false,
          message: `Discovery Queue failed: ${String(err)}`,
        });
      } finally {
        setLoading(false);
      }
    },
    [country]
  );

  useEffect(() => {
    loadQueue(false);
  }, [loadQueue]);

  const items = queueResp?.items ?? [];
  const currentGame = !completed && activeIdx < items.length ? items[activeIdx] : null;

  useEffect(() => {
    if (!currentGame || currentGame.hltb || hltbMap[currentGame.appId]) return;
    let cancelled = false;
    call<
      [{ appId: number; name: string }[]],
      { results: Record<string, HltbData> }
    >("fetch_hltb_batch", [{ appId: currentGame.appId, name: currentGame.name }])
      .then((res) => {
        if (cancelled || !res?.results) return;
        const entry = res.results[String(currentGame.appId)];
        if (entry) {
          setHltbMap((prev) => ({ ...prev, [currentGame.appId]: entry }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentGame?.appId, currentGame?.name, currentGame?.hltb, hltbMap]);

  const handleNextOrSkip = async () => {
    if (!currentGame || working) return;
    setWorking(true);
    try {
      const token = await readSteamWebApiToken();
      if (token) {
        await call("skip_discovery_queue_item", token, currentGame.appId).catch(() => {});
      }
    } finally {
      setWorking(false);
    }

    if (activeIdx + 1 >= items.length) {
      setCompleted(true);
    } else {
      setActiveIdx((prev) => prev + 1);
    }
  };

  const handleAddToWishlist = async () => {
    if (!currentGame || working) return;
    setWorking(true);
    try {
      const viaClient = await tryClientAddToWishlist(currentGame.appId);
      if (viaClient) {
        onWishlisted(currentGame.appId);
        toaster.toast({
          title: "Wishlist Browser",
          body: `Added ${currentGame.name} to your Steam Wishlist.`,
        });
        return;
      }

      const token = await readSteamWebApiToken();
      const res = await call<[string, number], { ok: boolean; message?: string }>(
        "add_to_wishlist",
        token,
        currentGame.appId
      );
      if (res?.ok) {
        onWishlisted(currentGame.appId);
        toaster.toast({
          title: "Wishlist Browser",
          body: `Added ${currentGame.name} to your Steam Wishlist.`,
        });
      } else {
        toaster.toast({
          title: "Wishlist Browser",
          body: res?.message || "Could not add directly; opening Steam Store instead.",
        });
        openSteamStorePage(currentGame.appId);
      }
    } finally {
      setWorking(false);
    }
  };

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
        <div style={{ fontSize: "15px", fontWeight: 600 }}>Loading your Steam Discovery Queue...</div>
      </div>
    );
  }

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "14px" }}
    >
      {/* Top Action Strip */}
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
        <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "14px", fontWeight: 700 }}>
          <FaCompass color="#66c0f4" size={16} />
          <span>Steam Discovery Queue</span>
          {queueResp?.status === "ok" && items.length > 0 && !completed && (
            <span
              style={{
                fontSize: "12px",
                color: "#c6d4df",
                backgroundColor: "rgba(255,255,255,0.08)",
                padding: "2px 8px",
                borderRadius: "999px",
              }}
            >
              {activeIdx + 1} of {items.length}
            </span>
          )}
        </div>

        <Focusable flow-children="horizontal" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <DialogButton
            onClick={() => loadQueue(true)}
            disabled={working}
            style={{ width: "auto", padding: "7px 14px", display: "inline-flex", alignItems: "center", gap: "6px" }}
          >
            <FaSync size={11} /> New Queue
          </DialogButton>
          <DialogButton
            onClick={() => openDiscoveryQueueWeb()}
            style={{ width: "auto", padding: "7px 14px", display: "inline-flex", alignItems: "center", gap: "6px" }}
          >
            <FaExternalLinkAlt size={11} /> Open in Steam Web
          </DialogButton>
        </Focusable>
      </Focusable>

      {queueResp?.status !== "ok" ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "10px",
            padding: "28px 24px",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <FaCompass size={32} color="#66c0f4" />
          <div style={{ fontSize: "18px", fontWeight: 700 }}>
            {queueResp?.status === "auth_required"
              ? "Steam Client Session Required for Native Queue"
              : "Unable to Load Discovery Queue"}
          </div>
          <div style={{ fontSize: "13px", color: "#b8bcbf", maxWidth: "560px", lineHeight: 1.45 }}>
            {queueResp?.message ||
              "Steam's personalized Discovery Queue requires an active signed-in session token."}
          </div>
          <Focusable flow-children="horizontal" style={{ display: "flex", gap: "10px", marginTop: "4px" }}>
            <DialogButtonPrimary
              onClick={() => openDiscoveryQueueWeb()}
              style={{ width: "auto", padding: "9px 18px" }}
            >
              Open Steam Discovery Queue
            </DialogButtonPrimary>
            <DialogButton onClick={() => loadQueue(false)} style={{ width: "auto", padding: "9px 18px" }}>
              Retry
            </DialogButton>
          </Focusable>
        </div>
      ) : completed || items.length === 0 ? (
        <div
          style={{
            backgroundColor: "rgba(89, 191, 64, 0.08)",
            border: "1px solid rgba(89, 191, 64, 0.3)",
            borderRadius: "10px",
            padding: "30px 24px",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <FaCheck size={30} color="#59bf40" />
          <div style={{ fontSize: "18px", fontWeight: 700 }}>Queue Complete!</div>
          <div style={{ fontSize: "13px", color: "#c6d4df" }}>
            You've explored all titles in this Discovery Queue. Generate a fresh batch or open Steam's
            Discovery Queue page.
          </div>
          <Focusable flow-children="horizontal" style={{ display: "flex", gap: "10px" }}>
            <DialogButtonPrimary onClick={() => loadQueue(true)} style={{ width: "auto", padding: "9px 18px" }}>
              Start Next Queue
            </DialogButtonPrimary>
            <DialogButton onClick={() => openDiscoveryQueueWeb()} style={{ width: "auto", padding: "9px 18px" }}>
              Open in Steam Web
            </DialogButton>
          </Focusable>
        </div>
      ) : currentGame ? (
        <>
          {/* Featured Queue Card */}
          <div
            style={{
              backgroundColor: "#1b2432",
              border: "1px solid rgba(255,255,255,0.1)",
              borderRadius: "10px",
              padding: "16px",
              display: "flex",
              flexDirection: "column",
              gap: "14px",
            }}
          >
            <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "flex-start" }}>
              <img
                src={currentGame.headerImage}
                alt={currentGame.name}
                style={{
                  width: "360px",
                  maxWidth: "100%",
                  aspectRatio: "460 / 215",
                  objectFit: "cover",
                  borderRadius: "8px",
                  flexShrink: 0,
                  backgroundColor: "#10161e",
                }}
              />

              <div style={{ flex: "1 1 280px", minWidth: 0, display: "flex", flexDirection: "column", gap: "8px" }}>
                <div style={{ fontSize: "21px", fontWeight: 800, color: "#ffffff", lineHeight: 1.2 }}>
                  {currentGame.name}
                </div>

                {currentGame.developers.length > 0 && (
                  <div style={{ fontSize: "12px", color: "#8f98a0" }}>
                    {currentGame.developers.join(", ")}
                  </div>
                )}

                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
                  {(() => {
                    const deck = getDeckCompatInfo(currentGame.deckCategory);
                    const hltbEntry = currentGame.hltb ?? hltbMap[currentGame.appId];
                    const hltbText = formatHltbPill(hltbEntry, hltbDisplay);
                    const deals = computeDealMetrics(currentGame);
                    const steamPriceText = currentGame.isFree
                      ? "Free"
                      : formatPrice(currentGame.priceCents, country, currentGame.formattedPrice) ||
                        (currentGame.isComingSoon ? currentGame.releaseText || "Coming Soon" : "TBA");

                    return (
                      <>
                        <span
                          style={{
                            backgroundColor: deck.color,
                            color: "#0c1218",
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "2px 7px",
                            borderRadius: "4px",
                          }}
                        >
                          {deck.label}
                        </span>
                        {currentGame.reviewPercent !== null && (
                          <span
                            style={{
                              fontSize: "12px",
                              fontWeight: 700,
                              color: getReviewColor(currentGame.reviewPercent),
                            }}
                          >
                            {currentGame.reviewPercent}% ({formatReviewCount(currentGame.reviewCount)})
                          </span>
                        )}
                        {hltbText && (
                          <span
                            style={{
                              backgroundColor: "rgba(102, 192, 244, 0.16)",
                              color: "#9fd6f9",
                              fontSize: "11px",
                              fontWeight: 600,
                              padding: "2px 7px",
                              borderRadius: "4px",
                            }}
                          >
                            ⏱ {hltbText}
                          </span>
                        )}
                        {deals.isHistoricalLow && (
                          <span
                            style={{
                              backgroundColor: "#ffd75e",
                              color: "#11161d",
                              fontSize: "11px",
                              fontWeight: 800,
                              padding: "2px 7px",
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
                              fontSize: "12px",
                              fontWeight: 800,
                              padding: "2px 7px",
                              borderRadius: "4px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                            }}
                          >
                            {deals.bestDiscountSource === "itad" ? (
                              <FaTag size={10} />
                            ) : (
                              <FaSteam size={10} />
                            )}
                            -{deals.bestDiscountPct}%
                            {deals.bestDiscountSource === "itad"
                              ? ` ${deals.bestDiscountShopName}`
                              : ""}
                          </span>
                        )}
                        {deals.bestPriceSource === "itad" && currentGame.itad?.current ? (
                          <>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "14px",
                                fontWeight: 800,
                                color: "#beee11",
                              }}
                            >
                              <FaTag size={11} color="#a6ff7a" />
                              {formatPrice(
                                currentGame.itad.current.priceCents,
                                currentGame.itad.current.currency
                              )}{" "}
                              ({currentGame.itad.current.shopName})
                            </span>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "12px",
                                fontWeight: 600,
                                color: "#9eb4c8",
                              }}
                            >
                              <FaSteam size={11} color="#66c0f4" />
                              {steamPriceText}
                            </span>
                          </>
                        ) : (
                          <>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "14px",
                                fontWeight: 700,
                                color: "#ffffff",
                              }}
                            >
                              <FaSteam size={11} color="#66c0f4" />
                              {steamPriceText}
                            </span>
                            {deals.hasDistinctItadDeal && currentGame.itad?.current && (
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "4px",
                                  fontSize: "12px",
                                  fontWeight: 600,
                                  color: "#9eb4c8",
                                }}
                              >
                                <FaTag size={10} color="#a4d007" />
                                {currentGame.itad.current.shopName}:{" "}
                                {formatPrice(
                                  currentGame.itad.current.priceCents,
                                  currentGame.itad.current.currency
                                )}
                              </span>
                            )}
                          </>
                        )}
                      </>
                    );
                  })()}
                </div>

                {currentGame.shortDescription && (
                  <div style={{ fontSize: "13px", color: "#c6d4df", lineHeight: 1.45 }}>
                    {currentGame.shortDescription}
                  </div>
                )}

                {currentGame.tags.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {currentGame.tags.slice(0, 5).map((tag) => (
                      <span
                        key={tag}
                        style={{
                          fontSize: "11px",
                          color: "#b8c2cc",
                          backgroundColor: "rgba(255,255,255,0.07)",
                          padding: "2px 7px",
                          borderRadius: "4px",
                        }}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <Focusable
              flow-children="row"
              navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
              style={{ display: "flex", flexWrap: "wrap", gap: "10px", paddingTop: "4px" }}
            >
              <DialogButton
                onClick={() => onOpenDetails(currentGame)}
                style={{ width: "auto", padding: "9px 16px" }}
              >
                Deals & Details
              </DialogButton>

              <DialogButton
                onClick={handleAddToWishlist}
                disabled={working || wishlistedIds.has(currentGame.appId)}
                style={{
                  width: "auto",
                  padding: "9px 16px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <FaHeart size={12} color={wishlistedIds.has(currentGame.appId) ? "#59bf40" : "#66c0f4"} />
                {wishlistedIds.has(currentGame.appId) ? "Wishlisted" : "Add to Wishlist"}
              </DialogButton>

              <DialogButtonPrimary
                onClick={handleNextOrSkip}
                disabled={working}
                style={{
                  width: "auto",
                  padding: "9px 18px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <FaForward size={12} /> {activeIdx + 1 >= items.length ? "Finish Queue" : "Next / Skip"}
              </DialogButtonPrimary>

              <DialogButton
                onClick={() => openSteamStorePage(currentGame.appId)}
                style={{ width: "auto", padding: "9px 16px" }}
              >
                Steam Store
              </DialogButton>
            </Focusable>
          </div>

          {/* Queue Strip */}
          {items.length > 1 && (
            <div>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#8f98a0", marginBottom: "8px" }}>
                IN THIS QUEUE
              </div>
              <Focusable
                flow-children="row"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}
              >
                {items.map((item, idx) => (
                  <Focusable
                    key={item.appId}
                    className={`dwb-chip ${idx === activeIdx ? "dwb-chip-active" : ""}`}
                    focusClassName="dwb-focused"
                    onActivate={() => setActiveIdx(idx)}
                    onClick={() => setActiveIdx(idx)}
                  >
                    {idx + 1}. {item.name}
                  </Focusable>
                ))}
              </Focusable>
            </div>
          )}
        </>
      ) : null}
    </Focusable>
  );
};
