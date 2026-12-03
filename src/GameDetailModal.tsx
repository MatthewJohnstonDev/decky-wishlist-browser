import React, { useEffect, useRef, useState } from "react";
import { call } from "@decky/api";
import {
  DialogButton,
  DialogButtonPrimary,
  DialogFooter,
  Focusable,
  GamepadButton,
  ModalRoot,
  NavEntryPositionPreferences,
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
  max-height: min(600px, calc(100vh - 140px));
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
}
.dwb-modal-scroll {
  flex: 1 1 auto !important;
  min-height: 0 !important;
  overflow-y: auto !important;
  overflow-x: hidden !important;
  padding: 0 6px 6px 0 !important;
  scroll-padding-top: 14px;
  scroll-padding-bottom: 14px;
  scroll-behavior: smooth;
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
.dwb-offer-row {
  border: 2px solid transparent;
  transition: border-color 0.12s ease, background-color 0.12s ease;
}
.dwb-offer-row.dwb-focused,
.dwb-offer-row.gpfocus {
  border-color: #66c0f4 !important;
  background: rgba(102, 192, 244, 0.22) !important;
  outline: none;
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const offerRefs = useRef<(HTMLDivElement | null)[]>([]);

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
  const rangeCurrentCents =
    dealsResp?.deals?.[0]?.priceCents ?? game.itad?.current?.priceCents ?? game.priceCents;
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
    <ModalRoot
      closeModal={closeModal}
      onCancel={closeModal}
      bAllowFullSize
      className="dwb-detail-modal"
    >
      <Focusable
        className="dwb-modal-shell"
        flow-children="column"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      >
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

        <Focusable
          ref={scrollRef}
          className="dwb-modal-scroll"
          flow-children="column"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        >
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

          {/* IsThereAnyDeal Section */}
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
                ISTHEREANYDEAL PRICES
              </span>
              {lowest && (
                <span
                  style={{
                    fontSize: "12px",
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

            {priceRange && (
              <div
                style={{
                  backgroundColor: "rgba(0,0,0,0.22)",
                  borderRadius: "6px",
                  padding: "7px 10px",
                  marginBottom: "8px",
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
                    flexWrap: "wrap",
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
                  {formatPrice(game.priceCents, country, game.formattedPrice) || "Price unavailable"}
                </strong>
                {game.discountPct > 0 ? ` (-${game.discountPct}%)` : ""}. Add a free ITAD API key in
                Wishlist Browser QAM settings to see live prices across 30+ PC stores and historical
                lows here.
              </div>
            ) : dealsResp && dealsResp.deals.length > 0 ? (
              <Focusable
                flow-children="column"
                navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                style={{ display: "flex", flexDirection: "column", gap: "6px" }}
              >
                {dealsResp.deals.slice(0, 6).map((offer, idx) => (
                  <Focusable
                    key={`${offer.shopName}-${idx}`}
                    ref={(el) => {
                      offerRefs.current[idx] = el;
                    }}
                    className="dwb-offer-row"
                    focusClassName="dwb-focused"
                    onOKActionDescription={offer.url ? "Open Store Deal" : undefined}
                    onGamepadFocus={() => {
                      if (idx === 0 && scrollRef.current) {
                        scrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
                      } else {
                        offerRefs.current[idx]?.scrollIntoView({
                          block: "nearest",
                          behavior: "smooth",
                        });
                      }
                    }}
                    onGamepadDirection={(evt) => {
                      if (
                        idx === 0 &&
                        evt.detail?.button === GamepadButton.DIR_UP &&
                        scrollRef.current &&
                        scrollRef.current.scrollTop > 0
                      ) {
                        scrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
                      }
                    }}
                    onActivate={() => {
                      if (offer.url) {
                        closeModal?.();
                        openWebUrl(offer.url);
                      }
                    }}
                    onClick={() => {
                      if (offer.url) {
                        closeModal?.();
                        openWebUrl(offer.url);
                      }
                    }}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                      padding: "7px 10px",
                      borderRadius: "6px",
                      backgroundColor: "rgba(0,0,0,0.32)",
                      cursor: offer.url ? "pointer" : "default",
                      boxSizing: "border-box",
                    }}
                  >
                    <div
                      style={{
                        minWidth: 0,
                        flex: "1 1 auto",
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: "6px",
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "#ffffff", fontSize: "13px" }}>
                        {offer.shopName}
                      </span>
                      {offer.drm && offer.drm.length > 0 && (
                        <span style={{ fontSize: "11px", color: "#8f98a0" }}>
                          DRM: {offer.drm.join(", ")}
                        </span>
                      )}
                      {offer.voucher && (
                        <span style={{ fontSize: "11px", color: "#ffd75e" }}>
                          Code: {offer.voucher}
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        flexShrink: 0,
                        whiteSpace: "nowrap",
                      }}
                    >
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
                  {formatPrice(game.priceCents, country, game.formattedPrice) || "Price unavailable"}
                </strong>
                . No other active ITAD deals found right now.
              </div>
            )}
          </div>
        </Focusable>

        <DialogFooter className="dwb-modal-footer">
          <Focusable
            className="dwb-modal-actions"
            style={{
              display: "flex",
              gap: "8px",
              width: "100%",
              boxSizing: "border-box",
            }}
            flow-children="row"
            navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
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
              preferredFocus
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
      </Focusable>
    </ModalRoot>
  );
};
