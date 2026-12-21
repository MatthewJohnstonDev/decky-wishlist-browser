import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  DialogButton,
  DialogButtonPrimary,
  Focusable,
  GamepadButton,
  ModalRoot,
  NavEntryPositionPreferences,
  TextField,
} from "@decky/ui";
import { FaCheck } from "react-icons/fa";
import { FEATURES } from "./filtering";
import { focusGamepadElement } from "./gamepadFocus";
import { ButtonHint, useInputWatcher } from "./inputMode";
import { THEME_ROOT } from "./theme";
import { createResetFilters } from "./uiStateCache";
import { useWheelHidesFocus } from "./wheelFocus";
import { DeckCompatIcon } from "./DeckCompatIcon";
import type {
  FamilyLibraryFilter,
  LengthFilter,
  ReleaseDateFilter,
  WishlistFilters,
  WishlistGame,
} from "./types";
import {
  countMatchingHotDeals,
  countMatchingWishlist,
  formatShortPriceLimit,
  getActiveFilterTags,
  REVIEW_COUNTS,
  type ActiveFilterKey,
} from "./utils";

const GENRES = new Set(["Action", "Adventure", "Casual", "Indie", "Massively Multiplayer", "Racing", "RPG",
  "Simulation", "Sports", "Strategy", "Puzzle", "Platformer", "Shooter", "Horror", "Survival", "Fighting"]);
const PRICE_OPTIONS = [0, 5, 10, 15, 20, 30, 50];
const MC_OPTIONS = [0, 70, 80, 85, 90];
const REVIEW_OPTIONS = [0, 70, 80, 85, 90, 95];
const LENGTH_OPTIONS: { value: LengthFilter; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "short", label: "< 10h" },
  { value: "medium", label: "10–25h" },
  { value: "long", label: "25h+" },
];
const RELEASE_DATE_OPTIONS: { value: ReleaseDateFilter; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "1y", label: "Last year" },
  { value: "older", label: "1+ year old" },
];
const FAMILY_OPTIONS: { value: FamilyLibraryFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "hide_family", label: "Hide in family" },
  { value: "only_family", label: "Only in family" },
];

const TAGS_PER_PAGE = 24;

const CATEGORIES = [
  { id: "price", label: "Price & deals" },
  { id: "tags", label: "Genres & tags" },
  { id: "features", label: "Features" },
  { id: "reviews", label: "Reviews & scores" },
  { id: "deck", label: "Steam Deck" },
  { id: "release", label: "Length & release" },
  { id: "ownership", label: "Ownership" },
] as const;
type Category = typeof CATEGORIES[number]["id"];

/** Where each filter lives, so a category can list what is picked in it. */
const CATEGORY_OF: Record<Exclude<ActiveFilterKey, "collectionId">, Category> = {
  onSaleOnly: "price", historicalLowOnly: "price", nearLowOnly: "price", endingSoon: "price", freeOnly: "price",
  minPrice: "price", maxPrice: "price", minDiscount: "price",
  includeTags: "tags", excludeTags: "tags",
  features: "features", hasDemo: "features",
  minReviewPercent: "reviews", reviewCountFilter: "reviews", minMetacritic: "reviews",
  deckVerifiedOnly: "deck", deckPlayableOnly: "deck", fullControllerOnly: "deck",
  lengthFilter: "release", releaseDateFilter: "release", releaseScope: "release", noEarlyAccess: "release", noDlc: "release",
  familyFilter: "ownership", includeFamilyGames: "ownership", externalFilter: "ownership",
};

type ToggleKey = "onSaleOnly" | "freeOnly" | "noDlc" | "noEarlyAccess" | "hasDemo" | "endingSoon" | "historicalLowOnly"
  | "nearLowOnly" | "deckVerifiedOnly" | "deckPlayableOnly" | "fullControllerOnly";

// --dwb-f is one pixel of the 1280 x 720 design, as --dwb-u is on the browser page. The height leaves
// room for Steam's header and button bars, which draw over dialogs.
const FILTERS_MODAL_CSS = `
${THEME_ROOT}
.dwb-filters-modal {
  --dwb-f: clamp(.8px, min(calc(100vw / 1280), calc(100vh / 720)), 3px);
  width: min(calc(1090 * var(--dwb-f)), 88vw) !important;
  max-width: 88vw !important;
  max-height: none !important;
  padding: 0 !important;
  overflow: hidden !important;
  box-sizing: border-box !important;
  border-radius: 8px;
  background: #1a2938 !important;
}
.dwb-filters-modal [class*="DialogContent_InnerWidth"] {
  max-width: 100% !important;
  width: 100% !important;
  padding: 0 !important;
  overflow: hidden !important;
  box-sizing: border-box !important;
}
.dwb-filters-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: min(calc(648 * var(--dwb-f)), calc(100vh - 100px));
  font-size: calc(16.5 * var(--dwb-f));
  font-weight: 500;
  line-height: 1.25;
  color: var(--dwb-text-soft);
}
.dwb-filters-header, .dwb-filters-footer {
  flex: none;
  display: flex;
  align-items: center;
  gap: calc(14 * var(--dwb-f));
  padding: 0 calc(24 * var(--dwb-f));
}
.dwb-filters-header { min-height: calc(60 * var(--dwb-f)); border-bottom: 1px solid var(--dwb-line); }
.dwb-filters-footer { min-height: calc(68 * var(--dwb-f)); border-top: 1px solid var(--dwb-line); }
.dwb-filters-title { font-size: 1.4em; font-weight: 750; letter-spacing: -.01em; color: var(--dwb-text); }
.dwb-filters-count {
  min-width: 1.7em; box-sizing: border-box; padding: .2em .5em; border-radius: 999px; text-align: center;
  background: var(--dwb-accent-solid); color: #0d1622; font-size: .88em; font-weight: 800; line-height: 1.3;
}
.dwb-filters-note { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dwb-text-muted); font-size: .92em; }
.dwb-filters-step { margin-left: auto; flex: none; display: flex; align-items: center; gap: .5em; font-size: .92em; font-weight: 600; }
:root[data-dwb-input=pointer] .dwb-filters-step { display: none; }
.dwb-filters-main { flex: 1; min-height: 0; display: flex; }
.dwb-filters-nav {
  flex: none;
  width: calc(272 * var(--dwb-f));
  max-width: 32%;
  box-sizing: border-box;
  padding: calc(12 * var(--dwb-f));
  display: flex;
  flex-direction: column;
  gap: calc(3 * var(--dwb-f));
  background: #121e2a;
}
.dwb-filters-category {
  flex: 1 1 0;
  min-height: 0;
  max-height: calc(60 * var(--dwb-f));
  box-sizing: border-box;
  padding: 0 calc(14 * var(--dwb-f));
  display: flex;
  flex-direction: column;
  justify-content: center;
  border-radius: 6px;
  border: 2px solid transparent;
  cursor: pointer;
  user-select: none;
}
.dwb-filters-category > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dwb-filters-category strong { font-size: 1.05em; font-weight: 620; }
.dwb-filters-category span { font-size: .86em; color: var(--dwb-accent-solid); }
.dwb-filters-category.is-active { background: #2a475e; color: var(--dwb-text); }
.dwb-filters-category.is-active span { color: #b5dffb; }
.dwb-filters-pane {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  box-sizing: border-box;
  padding: calc(18 * var(--dwb-f)) calc(24 * var(--dwb-f));
  display: flex;
  flex-direction: column;
  gap: calc(20 * var(--dwb-f));
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:root[data-dwb-input=pointer] .dwb-filters-pane { scrollbar-color: rgba(var(--dwb-accent), .5) transparent; }
.dwb-filters-group { flex: none; }
.dwb-filters-label {
  display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .2em 1em;
  margin-bottom: calc(9 * var(--dwb-f)); font-size: .92em; font-weight: 650; color: var(--dwb-text-muted);
}
.dwb-filters-label small { font-size: .95em; font-weight: 500; opacity: .85; }
.dwb-filters-chips { display: flex; flex-wrap: wrap; gap: calc(8 * var(--dwb-f)); }
.dwb-filter-pill {
  display: inline-flex;
  align-items: center;
  gap: .45em;
  min-height: calc(40 * var(--dwb-f));
  box-sizing: border-box;
  padding: 0 calc(12 * var(--dwb-f));
  border-radius: 6px;
  font-weight: 570;
  white-space: nowrap;
  background: rgba(var(--dwb-white), .075);
  color: #dbe6ef;
  border: 2px solid transparent;
  cursor: pointer;
  user-select: none;
}
.dwb-filter-pill svg { flex: none; }
.dwb-filter-pill small { font-size: .85em; color: #92a8ba; }
.dwb-filter-pill-active { background: #2f6d95; color: var(--dwb-text); }
.dwb-filter-pill-active small { color: #cfe9fb; }
.dwb-filter-pill.is-excluded { background: #7c3439; color: var(--dwb-text); }
.dwb-filter-pill.is-excluded small { color: #ffd3d3; }
.dwb-filter-pill.is-excluded > span:not(.dwb-filter-sign) { text-decoration: line-through; }
.dwb-filter-sign { font-size: 1.2em; font-weight: 800; line-height: 0; }
.dwb-filters-fields { display: flex; align-items: center; gap: calc(12 * var(--dwb-f)); }
.dwb-filters-fields > div:not(.dwb-filter-pill) { flex: 1; min-width: 0; }
.dwb-filters-pane [class*="DialogInputLabelGroup"] { margin-bottom: 0 !important; }
.dwb-filters-modal :is(.dwb-filter-pill, .dwb-filters-category):is(.dwb-focused, .gpfocus) {
  border-color: var(--dwb-text);
  box-shadow: var(--dwb-focus-ring);
  outline: none;
}
:root[data-dwb-input=pointer] :is(.dwb-filter-pill, .dwb-filters-category):hover { border-color: rgba(var(--dwb-white), .45); }
.dwb-filters-footer button {
  width: auto !important;
  min-width: 0 !important;
  min-height: calc(42 * var(--dwb-f)) !important;
  margin: 0 !important;
  padding: 0 calc(18 * var(--dwb-f)) !important;
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  gap: .6em;
  font-size: calc(16.5 * var(--dwb-f)) !important;
  white-space: nowrap !important;
}
.dwb-filters-footer .dwb-filters-apply { min-width: calc(200 * var(--dwb-f)) !important; }
.dwb-filters-footer .dwb-filters-note { flex: 1; white-space: normal; }
.dwb-filters-key {
  display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; flex: none;
  min-width: 2.4em; padding: .2em .45em; border: 1.5px solid currentColor; border-radius: 4px;
  font-size: .75em; font-weight: 750; line-height: 1.1; white-space: nowrap;
}
.dwb-filters-key.is-face:not(.is-key) {
  min-width: 0; width: 1.7em; height: 1.7em; padding: 0; border: 0; border-radius: 50%;
  background: #dfe8f0; color: var(--dwb-ink); font-weight: 800;
}
`;

export interface FiltersModalProps {
  mode: "wishlist" | "hot_deals";
  initialFilters: WishlistFilters;
  country: string;
  itadConfigured?: boolean;
  showHeroic?: boolean;
  showFamilyOption?: boolean;
  initialIncludeFamilyGames?: boolean;
  /** Used to show a live matching game count in the footer. */
  gamesForCount?: WishlistGame[];
  /** Feed-aware counter for Discover feeds with extra eligibility rules (e.g. For You, Ending Soon). */
  countGames?: (draft: WishlistFilters, includeFamilyGames: boolean) => number;
  nowEpochSec?: number;
  onApply: (nextFilters: WishlistFilters, nextIncludeFamilyGames?: boolean) => void;
  closeModal?: () => void;
}

export const FiltersModal: React.FC<FiltersModalProps> = ({
  mode,
  initialFilters,
  country,
  itadConfigured = true,
  showHeroic = false,
  showFamilyOption = false,
  initialIncludeFamilyGames = false,
  gamesForCount,
  countGames,
  nowEpochSec,
  onApply,
  closeModal,
}) => {
  const [draft, setDraft] = useState<WishlistFilters>(() => ({ ...initialFilters }));
  const [draftIncludeFamily, setDraftIncludeFamily] = useState<boolean>(
    () => initialIncludeFamilyGames
  );

  const active = useMemo(
    () => getActiveFilterTags(draft, { mode, country, includeFamilyGames: draftIncludeFamily }),
    [draft, mode, country, draftIncludeFamily]
  );

  const willReloadForFamily =
    mode === "hot_deals" && !initialIncludeFamilyGames && draftIncludeFamily;

  const liveMatchCount = useMemo(() => {
    if (willReloadForFamily) {
      return null;
    }
    if (mode === "hot_deals" && countGames) {
      return countGames(draft, draftIncludeFamily);
    }
    if (!gamesForCount) {
      return null;
    }
    if (mode === "wishlist") {
      return countMatchingWishlist(gamesForCount, draft, nowEpochSec);
    }
    const base =
      initialIncludeFamilyGames && !draftIncludeFamily
        ? gamesForCount.filter((g) => (g.familyCopies ?? 0) === 0)
        : gamesForCount;
    return countMatchingHotDeals(base, draft, nowEpochSec);
  }, [
    gamesForCount,
    countGames,
    willReloadForFamily,
    mode,
    draft,
    nowEpochSec,
    initialIncludeFamilyGames,
    draftIncludeFamily,
  ]);

  // Text as typed, so "4." survives until the next digit.
  const [inputs, setInputs] = useState<Partial<Record<"minPrice" | "maxPrice" | "minDiscount", string>>>({});
  const [tagQuery, setTagQuery] = useState("");
  const [limit, setLimit] = useState(TAGS_PER_PAGE);
  const [category, setCategory] = useState<Category>("price");
  const mainRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  useInputWatcher(mainRef);
  useWheelHidesFocus(mainRef);

  // Choices that need a service or a library. Decided once, so clearing one never removes it mid-visit.
  const [offered] = useState(() => {
    const family = showFamilyOption ||
      (mode === "wishlist" ? (initialFilters.familyFilter ?? "all") !== "all" : initialIncludeFamilyGames);
    const heroic = showHeroic || (initialFilters.externalFilter ?? "all") !== "all";
    return { family, heroic, lows: itadConfigured || initialFilters.historicalLowOnly || !!initialFilters.nearLowOnly };
  });
  const categories = CATEGORIES.filter(({ id }) => id !== "ownership" || offered.family || offered.heroic);

  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const game of gamesForCount ?? []) for (const tag of new Set(game.tags))
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    // A preset can hold tags no listed game has. Keep them here so they can be cleared.
    for (const tag of [...initialFilters.includeTags ?? [], ...initialFilters.excludeTags ?? []])
      if (!counts.has(tag)) counts.set(tag, 0);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [gamesForCount, initialFilters]);
  const found = tags.filter(([tag]) => tag.toLowerCase().includes(tagQuery.trim().toLowerCase()));
  const foundGenres = found.filter(([tag]) => GENRES.has(tag));
  const foundTags = found.filter(([tag]) => !GENRES.has(tag));

  const patch = (changes: Partial<WishlistFilters>) => setDraft(prev => ({ ...prev, ...changes }));

  const handleReset = () => {
    setDraft((prev) => ({
      ...createResetFilters(),
      searchQuery: prev.searchQuery,
      collectionId: prev.collectionId,
    }));
    setDraftIncludeFamily(false);
    setInputs({});
  };

  const handleApply = () => {
    onApply(draft, mode === "hot_deals" ? draftIncludeFamily : undefined);
    closeModal?.();
  };

  const enterPane = () =>
    focusGamepadElement(null, paneRef.current?.querySelector<HTMLElement>(".dwb-filter-pill") ?? null);

  // LB / RB swap the pane, which removes whatever was selected in it. Select the matching place in the new one.
  const refocus = useRef<"pane" | "nav" | null>(null);
  useEffect(() => {
    const target = refocus.current;
    refocus.current = null;
    if (target === "pane") enterPane();
    else if (target === "nav") {
      focusGamepadElement(null, mainRef.current?.querySelector<HTMLElement>(".dwb-filters-category.is-active") ?? null);
    }
  }, [category]);

  const handleButtonDown = (event: any) => {
    const button = event?.detail?.button;
    const lb = typeof GamepadButton?.BUMPER_LEFT === "number" ? GamepadButton.BUMPER_LEFT : 5;
    const rb = typeof GamepadButton?.BUMPER_RIGHT === "number" ? GamepadButton.BUMPER_RIGHT : 6;
    if (button !== lb && button !== rb) return;
    event.stopPropagation?.();
    event.preventDefault?.();
    if (event.detail.is_repeat) return;
    const focused = mainRef.current?.ownerDocument?.activeElement ?? null;
    refocus.current = paneRef.current?.contains(focused) ? "pane" : mainRef.current?.contains(focused) ? "nav" : null;
    const index = categories.findIndex(({ id }) => id === category) + (button === lb ? -1 : 1);
    setCategory(categories[(index + categories.length) % categories.length].id);
  };

  const pill = (key: React.Key, label: React.ReactNode, on: boolean, action: () => void, icon?: React.ReactNode) => (
    <Focusable key={key} className={"dwb-filter-pill" + (on ? " dwb-filter-pill-active" : "")}
      focusClassName="dwb-focused" aria-pressed={on} onActivate={action} onClick={action}>
      {on ? <FaCheck size=".75em" aria-hidden="true" /> : icon}<span>{label}</span>
    </Focusable>
  );
  const toggle = (key: ToggleKey, label: string, icon?: React.ReactNode) =>
    pill(key, label, !!draft[key], () => setDraft(prev => ({ ...prev, [key]: !prev[key] })), icon);
  function pick<T extends string | number>(options: readonly { value: T; label: string }[], current: T, choose: (value: T) => void) {
    return options.map(({ value, label }) => pill(value, label, current === value, () => choose(value)));
  }
  const group = (label: string, choices: React.ReactNode, hint?: string) => (
    <div key={label} className="dwb-filters-group">
      <div className="dwb-filters-label">{label}{hint && <small>{hint}</small>}</div>
      <Focusable className="dwb-filters-chips" flow-children="grid"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}>{choices}</Focusable>
    </div>
  );
  const tagPill = ([tag, count]: [string, number]) => {
    const included = !!draft.includeTags?.includes(tag);
    const excluded = !!draft.excludeTags?.includes(tag);
    // Include, then exclude, then clear.
    const cycle = () => setDraft(prev => {
      const wasIncluded = prev.includeTags?.includes(tag);
      const wasExcluded = prev.excludeTags?.includes(tag);
      const includeTags = (prev.includeTags ?? []).filter(item => item !== tag);
      const excludeTags = (prev.excludeTags ?? []).filter(item => item !== tag);
      if (wasIncluded) excludeTags.push(tag);
      else if (!wasExcluded) includeTags.push(tag);
      return { ...prev, includeTags, excludeTags };
    });
    return (
      <Focusable key={tag} focusClassName="dwb-focused" onActivate={cycle} onClick={cycle}
        className={"dwb-filter-pill" + (included ? " dwb-filter-pill-active" : excluded ? " is-excluded" : "")}
        aria-label={`${tag}, ${count} ${count === 1 ? "game" : "games"}, ${included ? "included" : excluded ? "excluded" : "off"}`}>
        {(included || excluded) && <span className="dwb-filter-sign">{included ? "+" : "−"}</span>}
        <span>{tag}</span><small>{count}</small>
      </Focusable>
    );
  };
  const numberField = (key: "minPrice" | "maxPrice" | "minDiscount", label: string) => (
    <div key={key}>
      <TextField label={label} value={inputs[key] ?? String(draft[key] || "")} placeholder="Any" onChange={e => {
        const raw = e.target.value.replace(",", ".");
        if (!/^\d{0,7}(\.\d{0,2})?$/.test(raw) || key === "minDiscount" && Number(raw) > 100) return;
        const amount = Number(raw) || 0;
        if (amount > 1000000) return;
        setInputs(prev => ({ ...prev, [key]: raw }));
        patch({ [key]: amount });
      }} />
    </div>
  );

  const pane = (): React.ReactNode => {
    switch (category) {
      case "price": return <>
        {group("Deals", <>
          {mode === "wishlist" && toggle("onSaleOnly", "On sale")}
          {offered.lows && toggle("historicalLowOnly", "★ All-time low")}
          {offered.lows && toggle("nearLowOnly", "Near low")}
          {toggle("endingSoon", "Ends within 24h")}
          {toggle("freeOnly", "Free to play")}
        </>, offered.lows ? "Near low is up to 15% above the lowest price" : undefined)}
        {group("Maximum price", pick(PRICE_OPTIONS.map(value => ({ value, label: formatShortPriceLimit(value, country) })),
          draft.maxPrice, maxPrice => { setInputs(prev => ({ ...prev, maxPrice: undefined })); patch({ maxPrice }); }))}
        <div className="dwb-filters-group">
          <div className="dwb-filters-label">Custom range</div>
          <Focusable className="dwb-filters-fields" flow-children="row">
            {numberField("minPrice", "Minimum price")}
            {numberField("maxPrice", "Maximum price")}
            {numberField("minDiscount", "Minimum % off")}
          </Focusable>
        </div>
      </>;
      case "tags": return <>
        <Focusable className="dwb-filters-group dwb-filters-fields" flow-children="row">
          <div>
            <TextField value={tagQuery} placeholder="Find a tag" onChange={e => { setTagQuery(e.target.value); setLimit(TAGS_PER_PAGE); }} />
          </div>
          {pill("any", "Match any", !draft.matchAll, () => patch({ matchAll: false }))}
          {pill("all", "Match all", !!draft.matchAll, () => patch({ matchAll: true }))}
        </Focusable>
        {foundGenres.length > 0 && group("Genres", foundGenres.map(tagPill), "Select to include, again to exclude, again to clear")}
        {foundTags.length > 0 && group("More tags in this list", <>
          {foundTags.slice(0, limit).map(tagPill)}
          {foundTags.length > limit && pill("more", "Show more tags", false, () => setLimit(limit + TAGS_PER_PAGE))}
        </>, foundGenres.length ? undefined : "Select to include, again to exclude, again to clear")}
        {!found.length && <div className="dwb-filters-note">{tagQuery.trim() ? "No tags match." : "These games have no tags yet."}</div>}
      </>;
      case "features": return <>
        {group("Player features", Object.entries(FEATURES).map(([key, label]) => {
          const id = Number(key), chosen = draft.features ?? [];
          return pill(id, label, chosen.includes(id), () => patch({
            features: chosen.includes(id) ? chosen.filter(item => item !== id) : [...chosen, id] }));
        }), "Games need every one you select")}
        {group("Try first", toggle("hasDemo", "Has demo"))}
      </>;
      case "reviews": return <>
        {group("Steam reviews, at least", pick(REVIEW_OPTIONS.map(value => ({ value, label: value ? `${value}%` : "Any" })),
          draft.minReviewPercent, minReviewPercent => patch({ minReviewPercent })))}
        {group("Number of reviews", pick((["any", "100", "1000", "10000", "under500", "under1000"] as const)
          .map(value => ({ value, label: REVIEW_COUNTS[value] })),
          draft.reviewCountFilter ?? "any", reviewCountFilter => patch({ reviewCountFilter })))}
        {group("Metacritic, at least", pick(MC_OPTIONS.map(value => ({ value, label: value ? String(value) : "Any" })),
          draft.minMetacritic, minMetacritic => patch({ minMetacritic })))}
      </>;
      case "deck": return <>
        {group("Deck rating, either or both", <>
          {toggle("deckVerifiedOnly", "Verified", <DeckCompatIcon category={3} size={15} />)}
          {toggle("deckPlayableOnly", "Playable", <DeckCompatIcon category={2} size={15} />)}
        </>)}
        {group("Controls", toggle("fullControllerOnly", "Full controller support"))}
      </>;
      case "release": return <>
        {group("Main story length", pick(LENGTH_OPTIONS, draft.lengthFilter, lengthFilter => patch({ lengthFilter })), "From HowLongToBeat")}
        {group("Release date", pick(RELEASE_DATE_OPTIONS, draft.releaseDateFilter ?? "any", releaseDateFilter => patch({ releaseDateFilter })))}
        {mode === "wishlist" && group("Show", pick([
          { value: "released", label: "Released" }, { value: "all", label: "All releases" }, { value: "upcoming", label: "Upcoming only" },
        ] as const, draft.releaseScope ?? "released", releaseScope => patch({ releaseScope })))}
        {group("Hide", <>{toggle("noEarlyAccess", "Hide Early Access")}{toggle("noDlc", "Hide DLC")}</>)}
      </>;
      case "ownership": return <>
        {offered.family && group("Steam Family", mode === "wishlist"
          ? pick(FAMILY_OPTIONS, draft.familyFilter ?? "all", familyFilter => patch({ familyFilter }))
          : pill("family", "Show family games", draftIncludeFamily, () => setDraftIncludeFamily(on => !on)))}
        {offered.heroic && group("Owned elsewhere, through Heroic", pick([
          { value: "all", label: "All" }, { value: "hide", label: "Hide owned" }, { value: "only", label: "Owned only" },
        ] as const, draft.externalFilter ?? "all", externalFilter => patch({ externalFilter })))}
      </>;
    }
  };

  const applyLabel =
    liveMatchCount !== null
      ? `Show ${liveMatchCount} ${liveMatchCount === 1 ? "game" : "games"}`
      : "Apply filters";
  const query = draft.searchQuery.trim();

  return (
    <ModalRoot
      className="dwb-filters-modal"
      closeModal={closeModal}
      onCancel={closeModal}
    >
      <style>{FILTERS_MODAL_CSS}</style>
      <Focusable className="dwb-filters-shell" flow-children="column" onButtonDown={handleButtonDown}
        onSecondaryButton={handleApply} onSecondaryActionDescription={applyLabel}>
        <div className="dwb-filters-header">
          <span className="dwb-filters-title">{mode === "wishlist" ? "Wishlist filters" : "Discover filters"}</span>
          {active.length > 0 && <span className="dwb-filters-count" aria-label={active.length + " active"}>{active.length}</span>}
          {query && <span className="dwb-filters-note">Search: &ldquo;{query}&rdquo;</span>}
          <span className="dwb-filters-step">
            <ButtonHint button="LB" className="dwb-filters-key" label="Previous category" />
            <ButtonHint button="RB" className="dwb-filters-key" label="Next category" />
            Category
          </span>
        </div>

        <Focusable ref={mainRef} className="dwb-filters-main" flow-children="row">
          <Focusable className="dwb-filters-nav" flow-children="column"
            navEntryPreferPosition={NavEntryPositionPreferences.PREFERRED_CHILD}>
            {categories.map(({ id, label }) => {
              const picked = active.filter(tag => tag.key !== "collectionId" && CATEGORY_OF[tag.key] === id);
              return (
                <Focusable key={id} className={"dwb-filters-category" + (category === id ? " is-active" : "")}
                  focusClassName="dwb-focused" preferredFocus={category === id} aria-selected={category === id}
                  onGamepadFocus={() => setCategory(id)} onClick={() => setCategory(id)} onActivate={enterPane}>
                  <strong>{label}</strong>
                  {picked.length > 0 && <span>{picked.map(tag => tag.label).join(", ")}</span>}
                </Focusable>
              );
            })}
          </Focusable>
          <Focusable ref={paneRef} key={category} className="dwb-filters-pane" flow-children="column">
            {pane()}
          </Focusable>
        </Focusable>

        <Focusable className="dwb-filters-footer" flow-children="row">
          <DialogButton onClick={handleReset} disabled={active.length === 0}>Reset all</DialogButton>
          <span className="dwb-filters-note">
            {willReloadForFamily && "Applying reloads Discover to include games from your Steam Family library."}
          </span>
          <DialogButton onClick={() => closeModal?.()}>
            Cancel <ButtonHint button="B" className="dwb-filters-key is-face" />
          </DialogButton>
          <DialogButtonPrimary className="dwb-filters-apply" onClick={handleApply}>
            {applyLabel} <ButtonHint button="X" className="dwb-filters-key is-face" />
          </DialogButtonPrimary>
        </Focusable>
      </Focusable>
    </ModalRoot>
  );
};
