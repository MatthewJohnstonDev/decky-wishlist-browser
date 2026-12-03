import React, { useEffect, useState } from "react";
import { call } from "@decky/api";
import {
  DialogBody,
  DialogButton,
  DialogButtonPrimary,
  DialogFooter,
  Focusable,
  ModalRoot,
  Spinner,
} from "@decky/ui";
import { FaSteam, FaTag } from "react-icons/fa";
import type { GameDealsResponse, HltbData, ItadPriceSummary, WishlistGame } from "./types";
import { openSteamStorePage, openWebUrl } from "./steamClient";
import {
  computeDealMetrics,
  formatHltbHours,
  formatPrice,
  formatReviewCount,
  getDeckCompatInfo,
  getReviewColor,
} from "./utils";

interface GameDetailModalProps {
  game: WishlistGame;
  country: string;
  onHltbLoaded?: (appId: number, hltb: HltbData) => void;
  onMetacriticLoaded?: (
    appId: number,
    mc: { score: number | null; url: string | null; loaded: boolean }
  ) => void;
  closeModal?: () => void;
}

const MODAL_CSS = `
.dwb-detail-modal {
  width: min(760px, calc(100vw - 80px)) !important;
  max-width: min(760px, calc(100vw - 80px)) !important;
  max-height: calc(100vh - 96px) !important;
  padding: 16px 20px !important;
  box-sizing: border-box !important;
  overflow: hidden !important;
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
  max-height: min(560px, calc(100vh - 190px));
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
}
.dwb-modal-scroll {
  flex: 1 1 auto !important;
  min-height: 0 !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  padding: 2px 6px 6px 2px !important;
  scroll-padding-top: 12px;
  scroll-padding-bottom: 12px;
  box-sizing: border-box !important;
}
.dwb-modal-footer {
  flex-shrink: 0 !important;
  margin-top: 10px !important;
  padding-top: 10px !important;
  border-top: 1px solid rgba(255,255,255,0.08);
}
.dwb-modal-actions button {
  width: auto !important;
  min-width: 0 !important;
  margin: 0 !important;
  padding: 8px 10px !important;
  font-size: 13px !important;
  line-height: 1.2 !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  box-sizing: border-box !important;
}
`;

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
  onHltbLoaded,
  onMetacriticLoaded,
  closeModal,
}) => {
  const [dealsResp, setDealsResp] = useState<GameDealsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    call<[number, string, string], GameDealsResponse>(
      "get_game_deals",
      game.appId,
      country,
      game.name
    )
      .then((res) => {
        if (cancelled) return;
        setDealsResp(res);
        if (res?.hltb && onHltbLoaded) {
          onHltbLoaded(game.appId, res.hltb);
        }
        if (res?.metacriticLoaded && onMetacriticLoaded) {
          onMetacriticLoaded(game.appId, {
            score: res.metacriticScore ?? null,
            url: res.metacriticUrl ?? null,
            loaded: true,
          });
        }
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

  const effectiveHltb = dealsResp?.hltb ?? game.hltb;
  const deckInfo = getDeckCompatInfo(game.deckCategory);
  const dealMetrics = computeDealMetrics(game);
  const lowest = game.itad?.lowest ?? null;
  const itadUrl =
    dealsResp?.itadUrl || game.itad?.itadUrl || `https://isthereanydeal.com/steam/app/${game.appId}/`;
  const steamPriceStr = game.isFree
    ? "Free"
    : formatPrice(game.priceCents, country, game.formattedPrice) || "Price unavailable";

  const isThirdPartyOffer = (offer: ItadPriceSummary | null | undefined): offer is ItadPriceSummary =>
    Boolean(
      offer &&
        offer.priceCents !== null &&
        offer.shopId !== 61 &&
        offer.shopName.trim().toLowerCase() !== "steam"
    );

  const topItadOffer: ItadPriceSummary | null =
    dealsResp?.deals?.find((offer) => isThirdPartyOffer(offer)) ??
    (isThirdPartyOffer(game.itad?.current) ? game.itad!.current : null);

  return (
    <ModalRoot
      closeModal={closeModal}
      onCancel={closeModal}
      bAllowFullSize
      className="dwb-detail-modal"
    >
      <div className="dwb-modal-shell">
        <style>{MODAL_CSS}</style>

        {/* Compact Horizontal Header */}
        <div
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
                  backgroundColor: deckInfo.color,
                  color: "#0b1117",
                  fontWeight: 700,
                  padding: "2px 6px",
                  borderRadius: "4px",
                  fontSize: "11px",
                  whiteSpace: "nowrap",
                }}
              >
                {deckInfo.label}
              </span>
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

        <DialogBody className="dwb-modal-scroll">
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

          {/* HowLongToBeat Section */}
          <div
            style={{
              backgroundColor: "rgba(255,255,255,0.04)",
              borderRadius: "8px",
              padding: "8px 10px",
              marginBottom: "10px",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "6px",
              }}
            >
              <span style={{ fontSize: "12px", fontWeight: 700, color: "#66c0f4", letterSpacing: "0.4px" }}>
                HOWLONGTOBEAT
              </span>
              {loading && !effectiveHltb && <Spinner style={{ width: "16px", height: "16px" }} />}
            </div>
            {effectiveHltb?.status === "ok" ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "8px" }}>
                {[
                  { label: "Main Story", val: formatHltbHours(effectiveHltb.mainHours) },
                  { label: "Main + Extras", val: formatHltbHours(effectiveHltb.mainExtraHours) },
                  { label: "Completionist", val: formatHltbHours(effectiveHltb.completionistHours) },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    style={{
                      backgroundColor: "rgba(0,0,0,0.28)",
                      borderRadius: "6px",
                      padding: "6px",
                      textAlign: "center",
                      minWidth: 0,
                    }}
                  >
                    <div style={{ fontSize: "14px", fontWeight: 700, color: "#ffffff" }}>
                      {stat.val || "—"}
                    </div>
                    <div style={{ fontSize: "11px", color: "#8f98a0", marginTop: "2px" }}>
                      {stat.label}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: "12px", color: "#8f98a0" }}>
                {loading ? "Looking up playtimes..." : "No HowLongToBeat time data found yet."}
              </div>
            )}
          </div>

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
              <span style={{ fontSize: "12px", fontWeight: 700, color: "#a4d007", letterSpacing: "0.4px" }}>
                PRICES
              </span>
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
                  <span style={{ fontSize: "16px", fontWeight: 800, color: "#ffffff" }}>
                    {steamPriceStr}
                  </span>
                  {game.discountPct > 0 && (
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
                      -{game.discountPct}%
                    </span>
                  )}
                  {game.discountPct > 0 && game.formattedOriginalPrice && (
                    <span
                      style={{
                        fontSize: "11px",
                        color: "#76808c",
                        textDecoration: "line-through",
                      }}
                    >
                      {game.formattedOriginalPrice}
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
                  <FaTag size={10} style={{ flexShrink: 0 }} />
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
                      <span style={{ fontSize: "16px", fontWeight: 800, color: "#beee11" }}>
                        {formatPrice(topItadOffer.priceCents, topItadOffer.currency)}
                      </span>
                      {topItadOffer.cut > 0 && (
                        <span
                          style={{
                            backgroundColor: "#1d5e45",
                            color: "#a6ff7a",
                            border: "1px solid rgba(166, 255, 122, 0.45)",
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "1px 5px",
                            borderRadius: "4px",
                          }}
                        >
                          -{topItadOffer.cut}%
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
                    No cheaper third-party deals right now.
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
              display: "flex",
              gap: "8px",
              width: "100%",
              boxSizing: "border-box",
            }}
            flow-children="horizontal"
          >
            <DialogButton style={{ flex: "0.9 1 0" }} onClick={() => closeModal?.()}>
              Close
            </DialogButton>
            <DialogButton
              style={{ flex: "1 1 0" }}
              onClick={() => {
                closeModal?.();
                openWebUrl(itadUrl);
              }}
            >
              ITAD
            </DialogButton>
            <DialogButtonPrimary
              style={{ flex: "1.4 1 0" }}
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
