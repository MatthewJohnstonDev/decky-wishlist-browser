import React, { useMemo } from "react";
import { Focusable, NavEntryPositionPreferences } from "@decky/ui";
import { GameCard } from "./GameCard";
import { openSteamStorePage } from "./steamClient";
import type { CalendarSection, CardView, HltbDisplayMode, WishlistGame } from "./types";
import { chunkIntoRows } from "./utils";

const openStore = (game: WishlistGame) => openSteamStorePage(game.appId);

interface ReleaseCalendarTabProps {
  sections: CalendarSection[];
  nowEpochSec: number;
  country: string;
  hltbDisplay: HltbDisplayMode;
  view: CardView;
  cardsPerRow: number;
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
  onOpenDetails,
  onRequestRemoveFromWishlist,
}) => {
  const sectionRows = useMemo(
    () => sections.map((section) => ({ section, rows: chunkIntoRows(section.items, cardsPerRow) })),
    [sections, cardsPerRow]
  );

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {sectionRows.length === 0 ? (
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
        sectionRows.map(({ section, rows }) => {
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
                      onRemoveOrIgnore={onRequestRemoveFromWishlist} />
                  ))}
                </Focusable>
              ))}
            </div>
          );
        })
      )}
    </Focusable>
  );
});
