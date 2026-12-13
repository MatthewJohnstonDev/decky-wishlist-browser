import React, { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { DialogButton, Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { focusGamepadElement } from "./gamepadFocus";
import { GameCard } from "./GameCard";
import { openSteamStorePage } from "./steamClient";
import type { CalendarSection, CardView, HltbDisplayMode, WishlistGame } from "./types";
import { uiStateCache } from "./uiStateCache";
import { chunkIntoRows, computeLoadMoreScrollTop } from "./utils";

const openStore = (game: WishlistGame) => openSteamStorePage(game.appId);
const CALENDAR_PAGE_STEP = 30;

interface ReleaseCalendarTabProps {
  sections: CalendarSection[];
  nowEpochSec: number;
  country: string;
  hltbDisplay: HltbDisplayMode;
  view: CardView;
  cardsPerRow: number;
  visibleLimit?: number;
  onLoadMore?: () => void;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onOpenDetails: (game: WishlistGame) => void;
  onRequestRemoveFromWishlist?: (game: WishlistGame) => void;
}

export const ReleaseCalendarTab: React.FC<ReleaseCalendarTabProps> = React.memo(({
  sections,
  nowEpochSec,
  country,
  hltbDisplay,
  view,
  cardsPerRow,
  visibleLimit = CALENDAR_PAGE_STEP,
  onLoadMore,
  scrollContainerRef,
  onOpenDetails,
  onRequestRemoveFromWishlist,
}) => {
  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const pendingLoadMoreRef = useRef<{
    prevShownCount: number;
    targetAppId: number | null;
    savedScrollTop: number;
  } | null>(null);

  const registerCardElement = useCallback((appId: number, el: HTMLDivElement | null) => {
    if (el) cardElementRefs.current.set(appId, el);
    else cardElementRefs.current.delete(appId);
  }, []);

  const registerCardNav = useCallback((appId: number, handle: any) => {
    if (handle) cardNavRefs.current.set(appId, handle);
    else cardNavRefs.current.delete(appId);
  }, []);

  const { visibleSections, shownCount, totalCount, nextTargetAppId } = useMemo(() => {
    let total = 0;
    for (const s of sections) total += s.items.length;

    const limit = Math.max(CALENDAR_PAGE_STEP, visibleLimit);
    let remaining = limit;
    let shown = 0;
    let nextId: number | null = null;
    const out: { section: CalendarSection; rows: WishlistGame[][] }[] = [];

    for (const section of sections) {
      if (remaining <= 0) {
        if (nextId === null && section.items.length > 0) {
          nextId = section.items[0].appId;
        }
        break;
      }
      if (section.items.length <= remaining) {
        out.push({ section, rows: chunkIntoRows(section.items, cardsPerRow) });
        shown += section.items.length;
        remaining -= section.items.length;
      } else {
        const sliced = section.items.slice(0, remaining);
        nextId = section.items[remaining]?.appId ?? null;
        out.push({ section, rows: chunkIntoRows(sliced, cardsPerRow) });
        shown += sliced.length;
        remaining = 0;
      }
    }
    return { visibleSections: out, shownCount: shown, totalCount: total, nextTargetAppId: nextId };
  }, [sections, cardsPerRow, visibleLimit]);

  useLayoutEffect(() => {
    const pending = pendingLoadMoreRef.current;
    if (!pending || shownCount <= pending.prevShownCount) return;
    pendingLoadMoreRef.current = null;

    const container = scrollContainerRef?.current ?? null;
    const targetAppId = pending.targetAppId;
    const align = () => {
      const cardEl = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
      const navHandle = targetAppId !== null ? cardNavRefs.current.get(targetAppId) ?? null : null;
      if (container) container.scrollTop = pending.savedScrollTop;
      if (cardEl || navHandle) focusGamepadElement(navHandle, cardEl);
      if (container && cardEl) {
        const containerRect = container.getBoundingClientRect();
        const cardRect = cardEl.getBoundingClientRect();
        const cardTop = cardRect.top - containerRect.top + container.scrollTop;
        const nextScrollTop = computeLoadMoreScrollTop(
          pending.savedScrollTop,
          container.clientHeight,
          cardTop,
          cardTop + cardRect.height
        );
        container.scrollTop = nextScrollTop;
        uiStateCache.calendarScrollTop = nextScrollTop;
      }
    };
    align();
    if (typeof window.requestAnimationFrame !== "function") return;
    const frame = window.requestAnimationFrame(align);
    return () => window.cancelAnimationFrame(frame);
  }, [shownCount, scrollContainerRef]);

  const handleLoadMore = () => {
    if (!onLoadMore) return;
    const container = scrollContainerRef?.current ?? null;
    pendingLoadMoreRef.current = {
      prevShownCount: shownCount,
      targetAppId: nextTargetAppId,
      savedScrollTop: container ? container.scrollTop : uiStateCache.calendarScrollTop,
    };
    const activeEl = container?.ownerDocument?.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== container?.ownerDocument?.body) {
      activeEl.blur?.();
    }
    onLoadMore();
  };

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
          No upcoming wishlist releases found.
        </div>
      ) : (
        <>
          {visibleSections.map(({ section, rows }) => {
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
                    {row.map((game) => (
                      <GameCard key={game.appId} game={game} country={country} view={view}
                        hltbDisplay={hltbDisplay} calendar="upcoming" nowEpochSec={nowEpochSec}
                        onOpenDetails={onOpenDetails} onOpenStore={openStore}
                        onRemoveOrIgnore={onRequestRemoveFromWishlist}
                        registerCardElement={registerCardElement}
                        registerCardNav={registerCardNav} />
                    ))}
                  </Focusable>
                ))}
              </div>
            );
          })}

          {onLoadMore && totalCount > shownCount && (
            <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
              <DialogButton
                onClick={handleLoadMore}
                style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
              >
                Load More ({shownCount} of {totalCount})
              </DialogButton>
            </Focusable>
          )}
        </>
      )}
    </Focusable>
  );
});
