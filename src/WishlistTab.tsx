import React from "react";
import { DialogButton, Focusable, NavEntryPositionPreferences, Spinner } from "@decky/ui";
import { GameCard } from "./GameCard";
import type { CardView, HltbDisplayMode, SortMode, WishlistGame } from "./types";
import { chunkIntoRows, isUnreleasedGame } from "./utils";

export interface WishlistTabProps {
  loading: boolean;
  /** The wishlist has games, whatever the filters leave. */
  hasGames: boolean;
  itadConfigured: boolean;
  itadError: string | null;
  statusMessage: string | null;
  filteredGames: WishlistGame[];
  visibleGames: WishlistGame[];
  releasedCount: number;
  unreleasedCount: number;
  /** Playtimes or ratings a filter needs are still loading. */
  checking: boolean;
  emptyCollection: boolean;
  searchQuery: string;
  onRetry: () => void;
  onSearchStore: (query: string) => void;
  onOpenCalendar: () => void;
  onResetFilters: () => void;
  onLoadMore: () => void;

  columns: number;
  sortMode: SortMode;
  country: string;
  hltbDisplay: HltbDisplayMode;
  view: CardView;
  nowEpochSec: number;
  onOpenDetails: (game: WishlistGame) => void;
  onOpenStore: (game: WishlistGame) => void;
  onSimilar: (game: WishlistGame) => void;
  onCollections: (game: WishlistGame) => void;
  onRemoveOrIgnore?: (game: WishlistGame) => void;
  registerCardElement: (appId: number, el: HTMLDivElement | null) => void;
  registerCardNav: (appId: number, handle: any) => void;
}

/** The Wishlist tab below the toolbar: notices, then the cards or the reason there are none. */
export function WishlistTab(props: WishlistTabProps) {
  const { loading, hasGames, itadConfigured, itadError, statusMessage, filteredGames } = props;
  return (
    <>
      {!loading && !itadConfigured && hasGames && (
        <div className="dwb-notice">
          Tip: Add a free IsThereAnyDeal API key (from isthereanydeal.com/dev/app/) in Settings →
          Services &amp; data to unlock <strong>all-time lows</strong> and multi-store deal
          comparisons.
        </div>
      )}

      {itadError && (
        <div className="dwb-notice is-error" role="alert">
          {itadError}
        </div>
      )}

      {loading ? (
        <div className="dwb-loading">
          <Spinner style={{ width: "36px", height: "36px" }} />
          <div style={{ fontSize: "15px" }}>Loading your Steam Wishlist & deals...</div>
        </div>
      ) : statusMessage && !hasGames ? (
        <div className="dwb-empty" style={{ maxWidth: "620px" }}>
          <div className="dwb-empty-title" style={{ fontSize: "17px" }}>Wishlist Unavailable</div>
          <div className="dwb-empty-text" style={{ color: "var(--dwb-text-soft)" }}>{statusMessage}</div>
          <Focusable style={{ display: "inline-flex", gap: "10px" }} flow-children="horizontal">
            <DialogButton onClick={props.onRetry}>Retry</DialogButton>
            <DialogButton onClick={() => props.onSearchStore("")}>Search Steam Store</DialogButton>
          </Focusable>
        </div>
      ) : filteredGames.length === 0 ? <NoMatches {...props} /> : <CardRows {...props} />}
    </>
  );
}

function NoMatches({
  releasedCount, unreleasedCount, checking, emptyCollection, searchQuery, onOpenCalendar, onSearchStore,
  onResetFilters,
}: WishlistTabProps) {
  return (
    <div className="dwb-empty">
      {releasedCount === 0 && unreleasedCount > 0 ? (
        <>
          <div className="dwb-empty-title">No released games on your wishlist</div>
          <div className="dwb-empty-text">
            All {unreleasedCount} wishlisted games are upcoming or TBA and can be viewed in the
            Release Calendar tab.
          </div>
          <DialogButton onClick={onOpenCalendar}>Open Release Calendar</DialogButton>
        </>
      ) : (
        <>
          <div className="dwb-empty-title">
            {checking
              ? "Checking games against your filters..."
              : emptyCollection
                ? "This collection has no released wishlist games. Add games from Game actions."
                : "No games match the current filters"}
          </div>
          <div className="dwb-empty-text">
            {releasedCount} released games are on your wishlist
            {unreleasedCount > 0 ? ` (${unreleasedCount} upcoming in Release Calendar)` : ""}.
          </div>
          <DialogButton onClick={() => onSearchStore(searchQuery)}>Search Steam Store</DialogButton>
          <DialogButton onClick={onResetFilters}>Reset Filters</DialogButton>
        </>
      )}
    </div>
  );
}

function CardRows({
  filteredGames, visibleGames, columns, sortMode, country, hltbDisplay, view, nowEpochSec, onLoadMore,
  onOpenDetails, onOpenStore, onSimilar, onCollections, onRemoveOrIgnore, registerCardElement, registerCardNav,
}: WishlistTabProps) {
  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "var(--dwb-space-4)" }}
    >
      {chunkIntoRows(visibleGames, columns).map((rowGames, rowIdx) => (
        <Focusable
          key={`row-${rowIdx}`}
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: "var(--dwb-space-4)",
          }}
        >
          {rowGames.map((game) => (
            <GameCard
              key={game.appId}
              game={game}
              calendar={isUnreleasedGame(game, nowEpochSec) ? "upcoming" : undefined}
              showDeadline={sortMode === "ending_soon"}
              country={country}
              hltbDisplay={hltbDisplay}
              view={view}
              onOpenDetails={onOpenDetails}
              nowEpochSec={nowEpochSec}
              onOpenStore={onOpenStore}
              onSimilar={onSimilar}
              onCollections={onCollections}
              onRemoveOrIgnore={onRemoveOrIgnore}
              registerCardElement={registerCardElement}
              registerCardNav={registerCardNav}
            />
          ))}
        </Focusable>
      ))}

      {filteredGames.length > visibleGames.length && (
        <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
          <DialogButton
            onClick={onLoadMore}
            style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
          >
            Load More ({visibleGames.length} of {filteredGames.length})
          </DialogButton>
        </Focusable>
      )}
    </Focusable>
  );
}
