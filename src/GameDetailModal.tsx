import React, { useEffect, useState } from "react";
import { call } from "@decky/api";
import {
  DialogBody,
  DialogButton,
  DialogButtonPrimary,
  DialogFooter,
  Focusable,
  ModalRoot,
  showModal,
  Spinner,
} from "@decky/ui";
import { FaSteam, FaUsers } from "react-icons/fa";
import {
  ControllerSupportIcon,
  DeckCompatIcon,
  getControllerSupportLabel,
} from "./DeckCompatIcon";
import { PriceInsights } from "./PriceInsights";
import { ItadIcon } from "./ItadIcon";
import { fetchHltb, fetchMetacritic } from "./metadata";
import type { GameDealsResponse, HltbData, WishlistGame } from "./types";
import { fetchAppFamilyCopyCount, openSteamStorePage, openWebUrl } from "./steamClient";
import {
  computeDealMetrics,
  detailPrices,
  countdown,
  formatHltbPill,
  formatPrice,
  formatReviewCount,
  getDeckCompatInfo,
  getMetacriticColor,
  getReviewColor,
} from "./utils";

interface GameDetailModalProps {
  game: WishlistGame;
  country: string;
  familyName?: string;
  onHltbLoaded?: (appId: number, hltb: HltbData) => void;
  onMetacriticLoaded?: (
    appId: number,
    mc: { score: number | null; url: string | null; loaded: boolean }
  ) => void;
  onRequestRemoveFromWishlist?: (game: WishlistGame) => void;
  closeModal?: () => void;
}

const MODAL_CSS = `
.dwb-detail-modal {
  width: min(760px, calc(100vw - 80px)) !important;
  max-width: min(760px, calc(100vw - 80px)) !important;
  max-height: calc(100vh - 64px) !important;
  overflow-y: auto !important;
  padding: 16px 20px !important;
  box-sizing: border-box !important;
}
.dwb-detail-modal [class*="DialogContent_InnerWidth"] {
  max-width: 100% !important;
  width: 100% !important;
  box-sizing: border-box !important;
}
.dwb-modal-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
}
.dwb-modal-body {
  flex: 0 0 auto !important;
  padding: 0 !important;
  margin: 0 !important;
  overflow: visible !important;
  box-sizing: border-box !important;
}
.dwb-modal-footer {
  flex-shrink: 0 !important;
  margin-top: 12px !important;
  padding-top: 10px !important;
  border-top: 1px solid rgba(255,255,255,0.08);
}
.dwb-modal-actions button {
  display: block !important;
  width: 100% !important;
  min-width: 0 !important;
  max-width: 100% !important;
  height: 38px !important;
  min-height: 38px !important;
  margin: 0 !important;
  padding: 0 10px !important;
  font-size: 13px !important;
  line-height: 38px !important;
  text-align: center !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  box-sizing: border-box !important;
}
.dwb-modal-shell .dcc-overlay {
  display: none !important;
}
`;

// Prevents decky-custom-cards from attaching library overlays to modal artwork.
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

function formatShortDate(isoOrEpoch: string | number | null | undefined): string {
  if (!isoOrEpoch) return "";
  try {
    const dt =
      typeof isoOrEpoch === "number"
        ? new Date(isoOrEpoch * 1000)
        : new Date(isoOrEpoch);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toLocaleDateString(undefined, { month: "short", year: "numeric" });
  } catch {
    return "";
  }
}

export const GameDetailModal: React.FC<GameDetailModalProps> = ({
  game,
  country,
  familyName,
  onHltbLoaded,
  onMetacriticLoaded,
  onRequestRemoveFromWishlist,
  closeModal,
}) => {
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

  useEffect(() => {
    let cancelled = false;
    setHltb(game.hltb);
    setMcScore(game.metacriticScore);
    if (!game.isComingSoon && game.name && (!game.hltb || game.hltb.stale)) {
      void fetchHltb([game]).then((results) => {
        const entry = results[game.appId];
        if (cancelled || !entry) return;
        setHltb(entry);
        onHltbLoaded?.(game.appId, entry);
      });
    }
    if (!game.isComingSoon && !game.metacriticLoaded) {
      void fetchMetacritic([game]).then((results) => {
        const entry = results[game.appId];
        if (cancelled || !entry?.loaded) return;
        setMcScore(entry.score);
        onMetacriticLoaded?.(game.appId, entry);
      });
    }
    return () => { cancelled = true; };
  }, [game, onHltbLoaded, onMetacriticLoaded]);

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
  const playtimes = formatHltbPill(hltb, "all") || formatHltbPill(hltb, "main");
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 60000);
    return () => clearInterval(timer);
  }, []);
  const snapshot = detailPrices(game, dealsResp, now);
  const dealMetrics = computeDealMetrics(snapshot, now);
  const id = dealsResp?.itadId ?? game.itad?.itadId ?? game.itadId;
  const lowest = game.itad?.lowest ?? null;
  const itadUrl =
    dealsResp?.itadUrl || game.itad?.itadUrl || `https://isthereanydeal.com/steam/app/${game.appId}/`;
  const steamPriceStr = dealMetrics.steamCents == null ? "Price unavailable" :
    formatPrice(dealMetrics.steamCents, dealMetrics.currency, snapshot.formattedPrice);
  const steamCut = dealMetrics.steamCents == null ? 0 : snapshot.discountPct;
  const topItadOffer = snapshot.itad?.current?.shopId === 61 ? null : snapshot.itad?.current;
  const topStoreUrl = topItadOffer?.url?.trim() || null;
  const actionCount = 3 + (topStoreUrl ? 1 : 0) + (onRequestRemoveFromWishlist ? 1 : 0);

  return (
    <ModalRoot
      closeModal={closeModal}
      onCancel={closeModal}
      bAllowFullSize
      className="dwb-detail-modal"
    >
      <div className="dwb-modal-shell" data-dcc-ignore="true">
        <style>{MODAL_CSS}</style>

        {/* Compact Horizontal Header */}
        <div
          className={DCC_IGNORE_CLASS}
          data-dcc-ignore="true"
          style={{
            flexShrink: 0,
            display: "flex",
            gap: "12px",
            alignItems: "center",
            marginBottom: "10px",
          }}
        >
          <img
            src={game.headerImage}
            alt={game.name}
            style={{
              width: "164px",
              height: "77px",
              flexShrink: 0,
              borderRadius: "6px",
              objectFit: "cover",
              display: "block",
              backgroundColor: "#141a22",
            }}
          />
          <div style={{ flex: "1 1 auto", minWidth: 0 }}>
            <div
              style={{
                fontSize: "17px",
                fontWeight: 700,
                color: "#ffffff",
                lineHeight: 1.2,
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
                flexWrap: "wrap",
                gap: "6px",
                alignItems: "center",
                marginTop: "6px",
                fontSize: "11px",
                color: "#c6d4df",
              }}
            >
              {game.developers.length > 0 && (
                <span
                  style={{
                    maxWidth: "180px",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {game.developers.join(", ")}
                </span>
              )}
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  backgroundColor: "rgba(255, 255, 255, 0.08)",
                  border: `1px solid ${deckInfo.color}`,
                  color: "#ffffff",
                  fontWeight: 700,
                  padding: "2px 7px 2px 4px",
                  borderRadius: "999px",
                  fontSize: "11px",
                  whiteSpace: "nowrap",
                }}
              >
                <DeckCompatIcon category={game.deckCategory} size={14} />
                <span>{deckInfo.label}</span>
              </span>
              {getControllerSupportLabel(game.controllerSupport) && (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                    backgroundColor: "rgba(255, 255, 255, 0.07)",
                    border: "1px solid rgba(255, 255, 255, 0.16)",
                    color: "#d7e3ee",
                    fontWeight: 600,
                    padding: "2px 7px",
                    borderRadius: "999px",
                    fontSize: "11px",
                    whiteSpace: "nowrap",
                  }}
                >
                  <ControllerSupportIcon support={game.controllerSupport} size={12} />
                  <span>{getControllerSupportLabel(game.controllerSupport)}</span>
                </span>
              )}
              {game.reviewPercent !== null && (
                <span
                  style={{
                    color: getReviewColor(game.reviewPercent),
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                  }}
                >
                  {game.reviewPercent}% ({formatReviewCount(game.reviewCount)})
                </span>
              )}
              {mcScore != null && (
                <span style={{ color: getMetacriticColor(mcScore), fontWeight: 600 }}>
                  Metacritic {mcScore}
                </span>
              )}
              {game.isComingSoon && (
                <span
                  style={{
                    backgroundColor: "#2a475e",
                    color: "#66c0f4",
                    padding: "2px 6px",
                    borderRadius: "4px",
                    fontSize: "11px",
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                  }}
                >
                  {game.releaseText || "Coming Soon"}
                </span>
              )}
            </div>
          </div>
        </div>

        <DialogBody className="dwb-modal-body">
          {familyCopies > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                backgroundColor: "rgba(102, 192, 244, 0.14)",
                border: "1px solid rgba(102, 192, 244, 0.45)",
                borderRadius: "6px",
                padding: "6px 10px",
                marginBottom: "10px",
                fontSize: "12px",
                fontWeight: 600,
                color: "#b8e1fb",
              }}
            >
              <FaUsers size={13} color="#66c0f4" style={{ flexShrink: 0 }} />
              <span>
                In {familyName ? `"${familyName}" ` : "Steam "}Family Library · {familyCopies}{" "}
                {familyCopies === 1 ? "copy" : "copies"} available
              </span>
            </div>
          )}

          {playtimes && (
            <div style={{ fontSize: "12px", color: "#b8e1fb", marginBottom: "8px" }}>
              HowLongToBeat · {playtimes}
            </div>
          )}
          {game.shortDescription && (
            <div
              style={{
                fontSize: "12px",
                lineHeight: 1.4,
                color: "#c6d4df",
                marginBottom: "10px",
                display: "-webkit-box",
                WebkitLineClamp: 3,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {game.shortDescription}
            </div>
          )}

          {/* Prices Section: Steam + Top ITAD Deal */}
          <div
            style={{
              backgroundColor: "rgba(255,255,255,0.04)",
              borderRadius: "8px",
              padding: "8px 10px",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "8px",
                gap: "8px",
                flexWrap: "wrap",
              }}
            >
              <DialogButton disabled={loading} style={{ fontSize: 13, width: "auto", minWidth: 0, padding: "5px 12px" }}
                onClick={() => showModal(<PriceInsights game={snapshot} id={id} country={country} />)}>
                Price insights
              </DialogButton>
              {dealMetrics.expiry && <span style={{ color: "#ffce81", fontSize: 12 }}>
                {dealMetrics.bestShopName} · {countdown(dealMetrics.expiry, now)}
              </span>}
              {lowest && (
                <span
                  style={{
                    fontSize: "11.5px",
                    color: dealMetrics.isHistoricalLow ? "#ffd75e" : "#c6d4df",
                    fontWeight: 600,
                    minWidth: 0,
                    wordBreak: "break-word",
                  }}
                >
                  {dealMetrics.isHistoricalLow ? "★ All-Time Low Now! " : "Historical Low: "}
                  {formatPrice(lowest.priceCents, lowest.currency)} ({lowest.cut}% off at{" "}
                  {lowest.shopName}
                  {lowest.timestamp ? ` · ${formatShortDate(lowest.timestamp)}` : ""})
                </span>
              )}
            </div>

            {game.itad && game.itad.bundledCount > 0 && (
              <div style={{ fontSize: "11px", color: "#8f98a0", marginBottom: "8px" }}>
                Previously included in {game.itad.bundledCount} bundle
                {game.itad.bundledCount === 1 ? "" : "s"}.
              </div>
            )}

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: "8px",
              }}
            >
              {/* Steam Price */}
              <div
                style={{
                  backgroundColor: "rgba(0,0,0,0.28)",
                  borderRadius: "6px",
                  padding: "8px 10px",
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "11px",
                    fontWeight: 700,
                    color: "#66c0f4",
                  }}
                >
                  <FaSteam size={12} style={{ flexShrink: 0 }} />
                  <span>Steam</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <span
                    style={{
                      fontSize: "16px",
                      fontWeight: 800,
                      color: steamCut > 0 ? "#beee11" : "#ffffff",
                    }}
                  >
                    {steamPriceStr}
                  </span>
                  {steamCut > 0 && (
                    <span
                      style={{
                        backgroundColor: "#4c6b22",
                        color: "#beee11",
                        fontSize: "11px",
                        fontWeight: 700,
                        padding: "1px 5px",
                        borderRadius: "4px",
                      }}
                    >
                      -{steamCut}%
                    </span>
                  )}
                  {steamCut > 0 && snapshot.formattedOriginalPrice && (
                    <span
                      style={{
                        fontSize: "11px",
                        color: "#76808c",
                        textDecoration: "line-through",
                      }}
                    >
                      {snapshot.formattedOriginalPrice}
                    </span>
                  )}
                </div>
              </div>

              {/* Top ITAD Price */}
              <div
                style={{
                  backgroundColor: "rgba(0,0,0,0.28)",
                  borderRadius: "6px",
                  padding: "8px 10px",
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "11px",
                    fontWeight: 700,
                    color: topItadOffer ? "#a6ff7a" : "#8f98a0",
                    minWidth: 0,
                  }}
                >
                  <ItadIcon size={12} />
                  <span
                    style={{
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {topItadOffer ? topItadOffer.shopName : "Top ITAD Deal"}
                  </span>
                </div>

                {loading && !topItadOffer ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#8f98a0", fontSize: "12px" }}>
                    <Spinner style={{ width: "14px", height: "14px" }} />
                    <span>Checking ITAD...</span>
                  </div>
                ) : dealsResp?.itadError ? (
                  <div style={{ fontSize: "11.5px", color: "#e57373" }}>{dealsResp.itadError}</div>
                ) : dealsResp && !dealsResp.itadConfigured ? (
                  <div style={{ fontSize: "11.5px", color: "#8f98a0", lineHeight: 1.3 }}>
                    Add a free ITAD API key in QAM settings to compare stores.
                  </div>
                ) : topItadOffer ? (
                  <>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <span
                        style={{
                          fontSize: "16px",
                          fontWeight: 800,
                          color: topItadOffer.cut > 0 ? "#beee11" : "#ffffff",
                        }}
                      >
                        {formatPrice(topItadOffer.priceCents, topItadOffer.currency)}
                      </span>
                      {topItadOffer.cut > 0 && (
                        <span
                          style={{
                            backgroundColor: "#4c6b22",
                            color: "#beee11",
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "1px 5px",
                            borderRadius: "4px",
                          }}
                        >
                          -{topItadOffer.cut}%
                        </span>
                      )}
                      {topItadOffer.regularCents !== null &&
                        topItadOffer.priceCents !== null &&
                        topItadOffer.regularCents > topItadOffer.priceCents && (
                          <span
                            style={{
                              fontSize: "11px",
                              color: "#76808c",
                              textDecoration: "line-through",
                            }}
                          >
                            {formatPrice(topItadOffer.regularCents, topItadOffer.currency)}
                          </span>
                        )}
                    </div>
                    {((topItadOffer.drm && topItadOffer.drm.length > 0) || topItadOffer.voucher) && (
                      <div style={{ fontSize: "10.5px", color: "#8f98a0", display: "flex", flexWrap: "wrap", gap: "6px" }}>
                        {topItadOffer.drm && topItadOffer.drm.length > 0 && (
                          <span>DRM: {topItadOffer.drm.join(", ")}</span>
                        )}
                        {topItadOffer.voucher && (
                          <span style={{ color: "#ffd75e" }}>Code: {topItadOffer.voucher}</span>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ fontSize: "12px", color: "#8f98a0" }}>
                    No matching third-party offers.
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogBody>

        <DialogFooter className="dwb-modal-footer">
          <Focusable
            className="dwb-modal-actions"
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${actionCount}, minmax(0, 1fr))`,
              gap: "8px",
              width: "100%",
              boxSizing: "border-box",
            }}
            flow-children="horizontal"
          >
            <DialogButton onClick={() => closeModal?.()}>
              Close
            </DialogButton>
            {onRequestRemoveFromWishlist && (
              <DialogButton
                onClick={() => {
                  closeModal?.();
                  onRequestRemoveFromWishlist(game);
                }}
              >
                Remove
              </DialogButton>
            )}
            <DialogButton
              onClick={() => {
                closeModal?.();
                openWebUrl(itadUrl);
              }}
            >
              ITAD
            </DialogButton>
            {topStoreUrl && topItadOffer && (
              <DialogButton
                onClick={() => {
                  closeModal?.();
                  openWebUrl(topStoreUrl);
                }}
              >
                {topItadOffer.shopName}
              </DialogButton>
            )}
            <DialogButtonPrimary
              onClick={() => {
                closeModal?.();
                openSteamStorePage(game.appId);
              }}
            >
              Steam Store
            </DialogButtonPrimary>
          </Focusable>
        </DialogFooter>
      </div>
    </ModalRoot>
  );
};
