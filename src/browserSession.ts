import { useCallback, useSyncExternalStore, type SetStateAction } from "react";
import { DEFAULT_SETTINGS, type BrowserTab, type CalendarSubTab, type DiscoverOrder,
  type HotDealsSortMode, type SortMode, type WishlistFilters, type WishlistSettings } from "./types.ts";

export const DEFAULT_FILTERS: WishlistFilters = {
  onSaleOnly: false,
  historicalLowOnly: false,
  deckVerifiedOnly: false,
  maxPrice: 0,
  minMetacritic: 0,
  minReviewPercent: 0,
  lengthFilter: "any",
  releaseDateFilter: "any",
  familyFilter: "all",
  searchQuery: "",
};

interface BrowserSession {
  activeTab: BrowserTab;
  calendarSubTab: CalendarSubTab;
  filters: WishlistFilters;
  sortMode: SortMode;
  sortCustomized: boolean;
  visibleLimit: number;
  calendarVisibleLimit: number;
  hotDealsSort: HotDealsSortMode;
  discoverOrder: DiscoverOrder;
  hotDealsFilters: WishlistFilters;
  hotDealsIncludeFamily: boolean;
  settings: WishlistSettings;
  libraryRefresh: number;
  pricingRevision: number;
  discoverRevision: number;
  /** Deals found after this time are listed as new until the browser is next opened from Quick Access. */
  newDealsSince: { account: string; at: number } | null;
  /** A game chosen in Quick Access. The browser opens its Deals & Details once the list has loaded. */
  openDetails: number | null;
}

const freshSession = (): BrowserSession => ({
  activeTab: "wishlist",
  calendarSubTab: "upcoming",
  filters: { ...DEFAULT_FILTERS },
  sortMode: "discount",
  sortCustomized: false,
  visibleLimit: 30,
  calendarVisibleLimit: 30,
  hotDealsSort: "for_you",
  discoverOrder: "default",
  hotDealsFilters: { ...DEFAULT_FILTERS },
  hotDealsIncludeFamily: false,
  settings: DEFAULT_SETTINGS,
  libraryRefresh: 0,
  pricingRevision: 0,
  discoverRevision: 0,
  newDealsSince: null,
  openDetails: null,
});

let session = freshSession();
const listeners = new Set<() => void>();

export function subscribeSession(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getSession(): Readonly<BrowserSession> {
  return session;
}

function publish(next: BrowserSession) {
  session = next;
  listeners.forEach(listener => listener());
}

export function resetSession() {
  publish(freshSession());
}

export function updateSession(changes: Partial<BrowserSession>) {
  const keys = Object.keys(changes) as (keyof BrowserSession)[];
  if (keys.some(key => !Object.is(session[key], changes[key]))) {
    publish({ ...session, ...changes });
  }
}

// Subscribe to a field so changing a filter doesn't re-render Quick Access.
export function useSessionField<K extends keyof BrowserSession>(key: K) {
  const value = useSyncExternalStore(subscribeSession, () => session[key]);
  const setValue = useCallback((action: SetStateAction<BrowserSession[K]>) => {
    const next = typeof action === "function" ? action(session[key]) : action;
    if (!Object.is(next, session[key])) publish({ ...session, [key]: next });
  }, [key]);
  return [value, setValue] as const;
}

// Both settings entry points commit here. Only pricing inputs invalidate a loaded wishlist.
export function publishSettings(settings: WishlistSettings, resetSort = false, restored = false) {
  const previous = session.settings;
  const pricingChanged = settings.country !== previous.country ||
    settings.steamIdOverride !== previous.steamIdOverride ||
    settings.itadApiKey !== previous.itadApiKey ||
    settings.itadDrmFilter !== previous.itadDrmFilter ||
    JSON.stringify(settings.itadShops) !== JSON.stringify(previous.itadShops);
  updateSession({
    settings,
    ...(pricingChanged || restored ? {
      pricingRevision: session.pricingRevision + 1,
      discoverRevision: session.discoverRevision + 1,
    } : {}),
    ...(resetSort ? { sortCustomized: false, sortMode: settings.defaultSort } : {}),
  });
}
