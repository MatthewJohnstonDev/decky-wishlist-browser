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
import type { GameDealsResponse, HltbData, WishlistGame } from "./types";
import { openSteamStorePage, openWebUrl } from "./steamClient";
import {
  computeDealMetrics,
  computePriceRangeMetrics,
  formatHltbHours,
  formatPrice,
  formatReviewCount,
  getDeckCompatInfo,
  getMetacriticColor,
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
  const effectiveMcScore =
    dealsResp?.metacriticLoaded ? dealsResp.metacriticScore ?? null : game.metacriticScore;
  const effectiveMcUrl = dealsResp?.metacriticUrl ?? game.metacriticUrl;
  const deckInfo = getDeckCompatInfo(game.deckCategory);
  const dealMetrics = computeDealMetrics(game);
  const lowest = game.itad?.lowest ?? null;
  const itadUrl = dealsResp?.itadUrl || game.itad?.itadUrl || `https://isthereanydeal.com/steam/app/${game.appId}/`;
  const rangeCurrentCents = dealsResp?.deals?.[0]?.priceCents ?? game.itad?.current?.priceCents ?? game.priceCents;
  const rangeRegularCents =
    lowest?.regularCents ?? dealsResp?.deals?.[0]?.regularCents ?? game.originalPriceCents;
  const priceRange = computePriceRangeMetrics(
    rangeCurrentCents,
    lowest?.priceCents ?? null,
    rangeRegularCents
  );
  const rangeCurrency =
    lowest?.currency ?? dealsResp?.deals?.[0]?.currency ?? game.itad?.current?.currency ?? country;

  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal} bAllowFullSize>
      <div
        style={{
          maxWidth: "720px",
          width: "100%",
          maxHeight: "calc(100vh - 110px)",
          overflowY: "auto",
          paddingRight: "4px",
        }}
      >
        {/* Header Hero */}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: "190px",
            borderRadius: "8px",
            overflow: "hidden",
            marginBottom: "14px",
            backgroundColor: "#141a22",
          }}
        >
          <img
            src={game.headerImage}
            alt={game.name}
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
              inset: 0,
              background:
                "linear-gradient(180deg, rgba(14,20,27,0.12) 0%, rgba(14,20,27,0.92) 100%)",
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-end",
              padding: "14px 16px",
            }}
          >
            <div style={{ fontSize: "20px", fontWeight: 700, color: "#ffffff", lineHeight: 1.2 }}>
              {game.name}
            </div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "8px",
                alignItems: "center",
                marginTop: "6px",
                fontSize: "12px",
                color: "#c6d4df",
              }}
            >
              {game.developers.length > 0 && <span>{game.developers.join(", ")}</span>}
              <span
                style={{
                  backgroundColor: deckInfo.color,
                  color: "#0b1117",
                  fontWeight: 700,
                  padding: "2px 7px",
                  borderRadius: "4px",
                  fontSize: "11px",
                }}
              >
                {deckInfo.label}
              </span>
              {game.reviewPercent !== null && (
                <span style={{ color: getReviewColor(game.reviewPercent), fontWeight: 600 }}>
                  {game.reviewPercent}% Positive ({formatReviewCount(game.reviewCount)})
                </span>
              )}
              {effectiveMcScore !== null && effectiveMcScore !== undefined && (
                <span
                  style={{
                    backgroundColor: getMetacriticColor(effectiveMcScore),
                    color: "#0b1117",
                    fontWeight: 800,
                    padding: "2px 7px",
                    borderRadius: "4px",
                    fontSize: "11px",
                  }}
                >
                  MC {effectiveMcScore}
                </span>
              )}
              {game.isComingSoon && (
                <span
                  style={{
                    backgroundColor: "#2a475e",
                    color: "#66c0f4",
                    padding: "2px 7px",
                    borderRadius: "4px",
                    fontSize: "11px",
                    fontWeight: 600,
                  }}
                >
                  {game.releaseText || "Coming Soon"}
                </span>
              )}
            </div>
          </div>
        </div>

        <DialogBody style={{ padding: "0 2px" }}>
          {game.shortDescription && (
            <div
              style={{
                fontSize: "13px",
                lineHeight: 1.45,
                color: "#c6d4df",
                marginBottom: "14px",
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
              padding: "10px 12px",
              marginBottom: "12px",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "8px",
              }}
            >
              <span style={{ fontSize: "12px", fontWeight: 700, color: "#66c0f4", letterSpacing: "0.4px" }}>
                HOWLONGTOBEAT
              </span>
              {loading && !effectiveHltb && <Spinner style={{ width: "16px", height: "16px" }} />}
            </div>
            {effectiveHltb?.status === "ok" ? (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px" }}>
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
                      padding: "8px",
                      textAlign: "center",
                    }}
                  >
                    <div style={{ fontSize: "15px", fontWeight: 700, color: "#ffffff" }}>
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

          {/* IsThereAnyDeal Section */}
          <div
            style={{
              backgroundColor: "rgba(255,255,255,0.04)",
              borderRadius: "8px",
              padding: "10px 12px",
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
                ISTHEREANYDEAL PRICES
              </span>
              {lowest && (
                <span style={{ fontSize: "12px", color: dealMetrics.isHistoricalLow ? "#ffd75e" : "#c6d4df", fontWeight: 600 }}>
                  {dealMetrics.isHistoricalLow ? "★ All-Time Low Now! " : "Historical Low: "}
                  {formatPrice(lowest.priceCents, lowest.currency)} ({lowest.cut}% off at{" "}
                  {lowest.shopName}
                  {lowest.timestamp ? ` · ${formatShortDate(lowest.timestamp)}` : ""})
                </span>
              )}
            </div>

            {priceRange && (
              <div
                style={{
                  backgroundColor: "rgba(0,0,0,0.22)",
                  borderRadius: "6px",
                  padding: "8px 10px",
                  marginBottom: "10px",
                  border: "1px solid rgba(255,255,255,0.06)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontSize: "11px",
                    marginBottom: "6px",
                    gap: "8px",
                  }}
                >
                  <span style={{ color: "#ffd75e", fontWeight: 600 }}>
                    Low: {formatPrice(priceRange.lowCents, rangeCurrency)}
                  </span>
                  <span style={{ color: "#66c0f4", fontWeight: 700 }}>
                    Now: {formatPrice(priceRange.currentCents, rangeCurrency)}
                  </span>
                  <span style={{ color: "#8f98a0" }}>
                    Reg: {formatPrice(priceRange.regularCents, rangeCurrency)}
                  </span>
                </div>
                <div
                  style={{
                    position: "relative",
                    height: "6px",
                    borderRadius: "999px",
                    background: "linear-gradient(90deg, #59bf40 0%, #66c0f4 55%, #76808c 100%)",
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      top: "50%",
                      left: `${priceRange.currentPct}%`,
                      transform: "translate(-50%, -50%)",
                      width: "12px",
                      height: "12px",
                      borderRadius: "50%",
                      backgroundColor: priceRange.currentPct <= 15 ? "#ffd75e" : "#ffffff",
                      border: "2px solid #0e141b",
                      boxShadow: "0 0 6px rgba(0,0,0,0.65)",
                    }}
                  />
                </div>
              </div>
            )}

            {game.itad && game.itad.bundledCount > 0 && (
              <div style={{ fontSize: "11px", color: "#8f98a0", marginBottom: "8px" }}>
                Previously included in {game.itad.bundledCount} bundle
                {game.itad.bundledCount === 1 ? "" : "s"}.
              </div>
            )}

            {loading ? (
              <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "#8f98a0", fontSize: "12px" }}>
                <Spinner style={{ width: "16px", height: "16px" }} />
                <span>Checking stores across IsThereAnyDeal...</span>
              </div>
            ) : dealsResp?.itadError ? (
              <div style={{ fontSize: "12px", color: "#e57373" }}>{dealsResp.itadError}</div>
            ) : dealsResp && !dealsResp.itadConfigured ? (
              <div style={{ fontSize: "12px", color: "#b8bcbf", lineHeight: 1.4 }}>
                Steam price:{" "}
                <strong style={{ color: "#ffffff" }}>
                  {formatPrice(game.priceCents, country, game.formattedPrice) || "TBA"}
                </strong>
                {game.discountPct > 0 ? ` (-${game.discountPct}%)` : ""}. Add a free ITAD API key in
                Wishlist Browser QAM settings to see live prices across 30+ PC stores and historical
                lows here.
              </div>
            ) : dealsResp && dealsResp.deals.length > 0 ? (
              <Focusable
                style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "180px", overflowY: "auto" }}
              >
                {dealsResp.deals.slice(0, 6).map((offer, idx) => (
                  <Focusable
                    key={`${offer.shopName}-${idx}`}
                    focusClassName="gpfocus"
                    onActivate={() => offer.url && openWebUrl(offer.url)}
                    onClick={() => offer.url && openWebUrl(offer.url)}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "7px 10px",
                      borderRadius: "6px",
                      backgroundColor: "rgba(0,0,0,0.32)",
                      cursor: offer.url ? "pointer" : "default",
                    }}
                  >
                    <div>
                      <span style={{ fontWeight: 600, color: "#ffffff", fontSize: "13px" }}>
                        {offer.shopName}
                      </span>
                      {offer.drm && offer.drm.length > 0 && (
                        <span style={{ fontSize: "11px", color: "#8f98a0", marginLeft: "8px" }}>
                          DRM: {offer.drm.join(", ")}
                        </span>
                      )}
                      {offer.voucher && (
                        <span
                          style={{
                            fontSize: "11px",
                            color: "#ffd75e",
                            marginLeft: "8px",
                          }}
                        >
                          Code: {offer.voucher}
                        </span>
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      {offer.cut > 0 && (
                        <span
                          style={{
                            backgroundColor: "#4c6b22",
                            color: "#beee11",
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: "4px",
                          }}
                        >
                          -{offer.cut}%
                        </span>
                      )}
                      <span style={{ fontWeight: 700, color: "#ffffff", fontSize: "14px" }}>
                        {formatPrice(offer.priceCents, offer.currency)}
                      </span>
                    </div>
                  </Focusable>
                ))}
              </Focusable>
            ) : (
              <div style={{ fontSize: "12px", color: "#8f98a0" }}>
                Steam price:{" "}
                <strong style={{ color: "#ffffff" }}>
                  {formatPrice(game.priceCents, country, game.formattedPrice) || "TBA"}
                </strong>
                . No other active ITAD deals found right now.
              </div>
            )}
          </div>
        </DialogBody>

        <DialogFooter style={{ marginTop: "14px" }}>
          <Focusable
            style={{ display: "flex", gap: "10px", justifyContent: "flex-end", width: "100%" }}
            flow-children="horizontal"
          >
            <DialogButton onClick={() => closeModal?.()}>Close</DialogButton>
            {effectiveMcUrl && (
              <DialogButton onClick={() => openWebUrl(effectiveMcUrl)}>Metacritic</DialogButton>
            )}
            <DialogButton onClick={() => openWebUrl(itadUrl)}>View on ITAD</DialogButton>
            <DialogButtonPrimary
              onClick={() => {
                closeModal?.();
                openSteamStorePage(game.appId);
              }}
            >
              Open Steam Store Page
            </DialogButtonPrimary>
          </Focusable>
        </DialogFooter>
      </div>
    </ModalRoot>
  );
};
