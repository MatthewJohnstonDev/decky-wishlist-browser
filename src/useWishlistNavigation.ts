import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";
import { useSessionField } from "./browserSession";
import { focusGamepadElement } from "./gamepadFocus";
import type { BrowserTab, CalendarSubTab, WishlistGame } from "./types";
import { uiStateCache } from "./uiStateCache";
import { computeLoadMoreScrollTop } from "./utils";

export function useWishlistNavigation(
  loading: boolean, isNewDeals: boolean, restoreFeed: MutableRefObject<boolean>,
) {
  const [activeTab, setActiveTab] = useSessionField("activeTab");
  const [calendarSubTab, setCalendarSubTab] = useSessionField("calendarSubTab");
  const [wishlistSubTab, setWishlistSubTab] = useSessionField("wishlistSubTab");
  const [hotDealsSort] = useSessionField("hotDealsSort");
  const enteringBrowser = useRef(true);
  const bumperTarget = useRef<HTMLElement | null>(null);
  const shouldRestoreScrollRef = useRef(true);
  const keepToolbarVisibleRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const restoringScrollRef = useRef(false);
  const restoringScrollFrameRef = useRef(0);
  const setScrollTopGuarded = useCallback((container: HTMLDivElement | null, top: number) => {
    if (!container) return;
    restoringScrollRef.current = true;
    container.scrollTop = top;
    if (typeof window.requestAnimationFrame !== "function") {
      restoringScrollRef.current = false;
      return;
    }
    if (restoringScrollFrameRef.current) {
      window.cancelAnimationFrame(restoringScrollFrameRef.current);
    }
    restoringScrollFrameRef.current = window.requestAnimationFrame(() => {
      restoringScrollFrameRef.current = 0;
      restoringScrollRef.current = false;
    });
  }, []);
  useEffect(() => () => {
    if (restoringScrollFrameRef.current) {
      window.cancelAnimationFrame(restoringScrollFrameRef.current);
    }
  }, []);
  useLayoutEffect(() => {
    enteringBrowser.current = false;
    restoreFeed.current = false;
    const target = bumperTarget.current;
    bumperTarget.current = null;
    if (target?.isConnected) focusGamepadElement(null, target);
  }, [activeTab, hotDealsSort]);

  const handleSelectTab = useCallback((tab: BrowserTab) => {
    shouldRestoreScrollRef.current = false;
    keepToolbarVisibleRef.current = true;
    setActiveTab(tab);
  }, []);

  const handleSelectCalendarSubTab = useCallback((subTab: CalendarSubTab) => {
    shouldRestoreScrollRef.current = false;
    keepToolbarVisibleRef.current = true;
    setCalendarSubTab(subTab);
  }, []);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const keepToolbar = keepToolbarVisibleRef.current;
    keepToolbarVisibleRef.current = false;
    if (keepToolbar) {
      setScrollTopGuarded(container, 0);
      return;
    }
    if (activeTab === "hot_deals") {
      shouldRestoreScrollRef.current = false;
      if (uiStateCache.hotDealsScrollTop <= 0 && uiStateCache.hotDealsLastAppId === null) {
        setScrollTopGuarded(container, 0);
      }
      return;
    }
    if (loading || !shouldRestoreScrollRef.current) return;
    shouldRestoreScrollRef.current = false;
    const savedTop = isNewDeals ? 0 :
      activeTab === "calendar"
        ? calendarSubTab === "recent"
          ? uiStateCache.recentScrollTop
          : uiStateCache.calendarScrollTop
        : uiStateCache.scrollTop;
    setScrollTopGuarded(container, savedTop);
    if (savedTop <= 0 || typeof window.requestAnimationFrame !== "function") return;
    const frame = window.requestAnimationFrame(() => {
      setScrollTopGuarded(scrollContainerRef.current, savedTop);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, activeTab, wishlistSubTab, isNewDeals, calendarSubTab, setScrollTopGuarded]);

  const chooseNewDeals = useCallback(() => {
    shouldRestoreScrollRef.current = false;
    keepToolbarVisibleRef.current = true;
    setWishlistSubTab("new_deals");
  }, [setWishlistSubTab]);
  return {
    enteringBrowser, bumperTarget, scrollContainerRef, restoringScrollRef, setScrollTopGuarded,
    handleSelectTab, handleSelectCalendarSubTab, chooseNewDeals,
  };
}

export function useWishlistPagination(
  visibleGames: WishlistGame[], filteredGames: WishlistGame[],
  scrollContainerRef: MutableRefObject<HTMLDivElement | null>, pageSize: number,
) {
  const [, setVisibleLimit] = useSessionField("visibleLimit");
  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const pendingLoadMoreRef = useRef<{
    prevVisibleCount: number;
    targetAppId: number | null;
    savedScrollTop: number;
  } | null>(null);
  const pendingRemoveFocusAppIdRef = useRef<number | null>(null);
  // Keep viewport anchored near the newly revealed row when clicking Load More
  // instead of following the shifted/unmounted button to the bottom of the new page.
  useLayoutEffect(() => {
    const pending = pendingLoadMoreRef.current;
    if (!pending) return;
    if (visibleGames.length <= pending.prevVisibleCount) return;

    pendingLoadMoreRef.current = null;
    const container = scrollContainerRef.current;
    const targetAppId =
      pending.targetAppId !== null &&
      visibleGames.some((g) => g.appId === pending.targetAppId)
        ? pending.targetAppId
        : visibleGames[pending.prevVisibleCount]?.appId ?? null;

    const getDesiredScrollTop = (cardEl: HTMLDivElement | null): number => {
      if (!container || !cardEl) {
        return pending.savedScrollTop;
      }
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

      if (container) {
        container.scrollTop = pending.savedScrollTop;
      }

      if (cardEl || navHandle) {
        focusGamepadElement(navHandle, cardEl);
      }

      if (container) {
        const nextScrollTop = getDesiredScrollTop(cardEl);
        container.scrollTop = nextScrollTop;
        uiStateCache.scrollTop = nextScrollTop;
      }
    };

    alignToFirstNewCard();

    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      const cardEl = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
      const desired = getDesiredScrollTop(cardEl);
      if (!isCardFocused(cardEl) || (container && Math.abs(container.scrollTop - desired) > 8)) {
        alignToFirstNewCard();
      }

      frame2 = window.requestAnimationFrame(() => {
        const el = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
        const targetTop = getDesiredScrollTop(el);
        if (!isCardFocused(el) || (container && Math.abs(container.scrollTop - targetTop) > 8)) {
          alignToFirstNewCard();
        }
      });
    });

    return () => {
      window.cancelAnimationFrame(frame1);
      if (frame2) {
        window.cancelAnimationFrame(frame2);
      }
    };
  }, [visibleGames]);

  // Restore focus to a neighboring card after removing a game from Wishlist.
  useLayoutEffect(() => {
    const nextAppId = pendingRemoveFocusAppIdRef.current;
    if (nextAppId === null) return;
    pendingRemoveFocusAppIdRef.current = null;
    const frame = window.requestAnimationFrame(() => {
      const cardEl = cardElementRefs.current.get(nextAppId) ?? null;
      const navHandle = cardNavRefs.current.get(nextAppId) ?? null;
      if (cardEl || navHandle) {
        focusGamepadElement(navHandle, cardEl);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [visibleGames]);

  const handleLoadMore = () => {
    const container = scrollContainerRef.current;
    const savedScrollTop = container ? container.scrollTop : uiStateCache.scrollTop;
    const prevVisibleCount = visibleGames.length;
    const targetAppId = filteredGames[prevVisibleCount]?.appId ?? null;

    pendingLoadMoreRef.current = {
      prevVisibleCount,
      targetAppId,
      savedScrollTop,
    };

    // Blur Load More before rows are inserted above it so the browser does not
    // auto-scroll to keep the shifted button in view.
    const activeEl = container?.ownerDocument?.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== container?.ownerDocument?.body) {
      activeEl.blur?.();
    }

    setVisibleLimit((prev) => prev + pageSize);
  };

  const registerCardElement = useCallback((appId: number, el: HTMLDivElement | null) => {
    if (el) {
      cardElementRefs.current.set(appId, el);
    } else {
      cardElementRefs.current.delete(appId);
    }
  }, []);

  const registerCardNav = useCallback((appId: number, handle: any) => {
    if (handle) {
      cardNavRefs.current.set(appId, handle);
    } else {
      cardNavRefs.current.delete(appId);
    }
  }, []);

  return { cardNavRefs, pendingRemoveFocusAppIdRef, handleLoadMore, registerCardElement, registerCardNav };
}
