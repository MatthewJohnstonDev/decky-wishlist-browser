import React from "react";
import { CARD_CSS, GameCard } from "./GameCard";
import { useCachedField } from "./uiStateCache";
import type { CardView, WishlistGame, WishlistSettings } from "./types";

// Quick Access can open Display before the wishlist has loaded.
const example: WishlistGame = {
  appId: 0, country: "US", name: "Example game", shortDescription: "", headerImage: "",
  developers: [], publishers: [], tags: [], isFree: false, priceCents: 999, originalPriceCents: 1999,
  formattedPrice: "$9.99", formattedOriginalPrice: "$19.99", discountPct: 50, discountEndDate: null,
  deckCategory: 3, controllerSupport: "full", releaseDate: null, releaseText: "2024", isComingSoon: false,
  isEarlyAccess: false, reviewPercent: 92, reviewCount: 3200, reviewScore: null, reviewLabel: null,
  wishlistOrder: 0, priority: 0, dateAdded: 0, itadId: null, itad: null, metacriticScore: 83, metacriticUrl: null,
  hltb: { status: "ok", gameName: null, mainHours: 8, mainExtraHours: 12, completionistHours: 22, allStylesHours: 16 },
};

const previewCss = CARD_CSS + `
.dwb-preview { position:sticky; top:0; align-self:start; min-width:0; display:grid; gap:12px; }
.dwb-preview .dwb-card { background:#1f2d3c; border-radius:7px; overflow:hidden; min-width:0; }
.dwb-preview .dwb-card-cover { background:linear-gradient(135deg,#356587,#152a43); }
.dwb-preview .dwb-list { grid-template-columns:88px minmax(0,1fr); }
.dwb-preview .dwb-list .dwb-offer { grid-area:2 / 1 / 3 / 3; }
.dwb-preview .dwb-list .dwb-meta { grid-area:3 / 1 / 4 / 3; margin:0 12px; }
.dwb-preview .dwb-list .dwb-title { grid-column:2; }
.dwb-preview .dwb-grid { display:flex; flex-direction:column; }
.dwb-preview small { color:var(--dwb-text-soft); line-height:1.45; }
`;

const noop = () => {};

export function CardPreview({ view, settings, preset }: {
  view: CardView;
  settings: WishlistSettings;
  preset: string;
}) {
  const [games] = useCachedField("games");
  const game = games.find(g => g.discountPct > 0 && g.headerImage) ?? games[0] ?? example;
  const list = view.layout === "list";
  return <aside className="dwb-preview" aria-label="Card preview">
    <style>{previewCss}</style>
    <span className="dwb-settings-kicker">{list ? "List preview" : "Card preview"}</span>
    <GameCard preview game={game} view={view} country={game.country} hltbDisplay={settings.hltbDisplay}
      onOpenDetails={noop} onOpenStore={noop} />
    <small>{preset} · {list ? "List" : settings.cardsPerRow + " cards per row"}</small>
    <small>Selected fields appear when available. {list && "List rows are shown folded to fit the preview."}</small>
  </aside>;
}
