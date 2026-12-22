import { scrollLongControl } from "../src/detailNavigation.ts";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as utils from "../src/utils.ts";
import { detailCache, load } from "./harness.mjs";

test("Game Details Steam Reviews and Metacritic tabs load, filter, paginate, and reveal spoilers", async (t) => {
  const calls = [];
  const openedUrls = [];
  const detailCacheMod = load("detailCache.ts", { react: React });
  const api = async (method, ...args) => {
    calls.push([method, ...args]);
    if (method === "get_steam_reviews") {
      const [, sort, sentiment, deckOnly, cursor] = args;
      if (cursor === "cur-2") {
        return {
          status: "ok",
          summary: { label: "Very Positive", totalPositive: 95, totalNegative: 5, totalReviews: 100, percentPositive: 95 },
          reviews: [{
            id: "rev-2", recommended: false, text: "Second page review.", createdAt: 1700000100,
            playtimeHours: 4.5, playtimeAtReviewHours: 4.5, votesUp: 1, votesFunny: 0,
            earlyAccess: false, receivedFree: false, steamDeck: deckOnly,
          }],
          cursor: null,
          hasMore: false,
        };
      }
      return {
        status: "ok",
        summary: { label: "Very Positive", totalPositive: 95, totalNegative: 5, totalReviews: 100, percentPositive: 95 },
        reviews: [{
          id: "rev-1", recommended: true,
          text: deckOnly ? "Locked 60fps on Steam Deck." : `Steam review (${sort}/${sentiment}).`,
          createdAt: 1700000000, playtimeHours: 32.4, playtimeAtReviewHours: 20.0,
          votesUp: 12, votesFunny: 2, earlyAccess: false, receivedFree: false, steamDeck: deckOnly,
        }],
        cursor: "cur-2",
        hasMore: true,
      };
    }
    if (method === "get_metacritic_reviews") {
      const [, , kind] = args;
      if (kind === "user") {
        return {
          status: "ok",
          kind: "user",
          pageUrl: "https://www.metacritic.com/game/hades/user-reviews/?platform=pc",
          summary: { score: 8.9, sentiment: "Generally favorable", positiveCount: 400, mixedCount: 20, negativeCount: 10, reviewCount: 430 },
          reviews: [{
            id: "u1", source: "PlayerOne", author: null, score: 9, quote: "Hidden ending twist!",
            date: "2026-02-01", url: null, spoiler: true, platform: "PC",
          }],
        };
      }
      return {
        status: "ok",
        kind: "critic",
        pageUrl: "https://www.metacritic.com/game/hades/critic-reviews/?platform=pc",
        summary: { score: 93, sentiment: "Universal acclaim", positiveCount: 40, mixedCount: 0, negativeCount: 0, reviewCount: 40 },
        reviews: [{
          id: "c1", source: "IGN", author: "Critic Name", score: 90, quote: "An instant roguelike classic.",
          date: "2020-09-17", url: "https://ign.example/hades", spoiler: false, platform: "PC",
        }, {
          id: "c2", source: "Longform", quote: "A long excerpt. ".repeat(100) + "Final sentence.",
          date: "2020-09-20", url: "https://example.org/article", spoiler: false, platform: "PC",
        }],
      };
    }
    return {};
  };

  const renderPanel = async (component, props) => {
    const mods = {
      react: React,
      "./utils": utils,
      "./detailCache": detailCacheMod,
      "@decky/api": { call: api },
      "./steamClient": { openWebUrl: (url) => openedUrls.push(url) },
    };
    const render = load("GameReviews.tsx", mods)[component];
    const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
    t.after(() => act(async () => root.unmount()));
    let tree;
    function Host() { tree = render(props); return null; }
    await act(async () => root.render(React.createElement(Host)));
    const allNodes = (e) => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(allNodes)] : [];
    const text = (e) => React.isValidElement(e) ? React.Children.toArray(e.props.children).map(text).join("") : String(e ?? "");
    return {
      content: () => text(tree),
      secondary: () => allNodes(tree).find(n => n.props.onSecondaryActionDescription === "Open article"),
      click: async (label) => {
        const item = allNodes(tree).find((n) => n.props.onClick && text(n).includes(label));
        assert.ok(item, "Missing " + label + " in " + text(tree));
        await act(async () => { await item.props.onClick(); });
      },
    };
  };

  // Steam Reviews panel: loads page 1, filters to Steam Deck, paginates page 2
  const steamCache = new detailCacheMod.DetailCache(8, 60_000, (r) => r.status === "ok");
  const steamUi = await renderPanel("SteamReviewsPanel", {
    appId: 1145360, cache: steamCache, reviewPercent: 98, reviewCount: 250000, reviewLabel: "Overwhelmingly Positive",
  });
  assert.match(steamUi.content(), /Steam review \(helpful\/all\)/);
  await steamUi.click("Steam Deck");
  assert.match(steamUi.content(), /Locked 60fps on Steam Deck/);
  await steamUi.click("Load more reviews");
  assert.match(steamUi.content(), /Second page review/);

  // Metacritic panel: shows critic review, opens article URL, switches to Users and reveals spoiler
  const mcCache = new detailCacheMod.DetailCache(8, 60_000, (r) => r.status !== "error");
  const mcUi = await renderPanel("MetacriticReviewsPanel", {
    appId: 1145360, mcScore: 93, mcUrl: "https://www.metacritic.com/game/pc/hades", cache: mcCache,
  });
  assert.match(mcUi.content(), /An instant roguelike classic/);
  await mcUi.click("IGN");
  assert.equal(openedUrls[0], "https://ign.example/hades");
  assert.doesNotMatch(mcUi.content(), /Final sentence/);
  await mcUi.click("Longform");
  assert.match(mcUi.content(), /Final sentence/);
  assert.equal(openedUrls.length, 1);
  await mcUi.click("Open article");
  assert.equal(openedUrls[1], "https://example.org/article");
  assert.match(mcUi.content(), /Final sentence/);
  mcUi.secondary().props.onSecondaryButton();
  assert.equal(openedUrls[2], "https://example.org/article");
  await mcUi.click("Users");
  assert.match(mcUi.content(), /Spoiler warning/);
  assert.doesNotMatch(mcUi.content(), /Hidden ending twist/);
  await mcUi.click("PlayerOne");
  assert.match(mcUi.content(), /Hidden ending twist/);
  assert.ok(calls.some(([m]) => m === "get_steam_reviews"));
  assert.ok(calls.some(([m]) => m === "get_metacritic_reviews"));
});

test("Review cards remain focusable when short and tall cards scroll smoothly before advancing", async (t) => {
  const mods = {
    react: React,
    "./utils": utils,
    "./detailCache": detailCache,
    "@decky/api": {
      call: async () => ({
        status: "ok",
        summary: { label: "Very Positive", totalPositive: 90, totalNegative: 10, totalReviews: 100, percentPositive: 90 },
        reviews: [
          {
            id: "short-1",
            recommended: true,
            text: "Short great game.",
            createdAt: 1700000000,
            playtimeHours: 12,
            playtimeAtReviewHours: 10,
            votesUp: 5,
            votesFunny: 0,
            earlyAccess: false,
            receivedFree: false,
            steamDeck: true,
          },
        ],
        cursor: null,
        hasMore: false,
      }),
    },
    "./steamClient": { openWebUrl() {} },
  };
  const { SteamReviewsPanel, buildSpotlightQuotes } = load("GameReviews.tsx", mods);
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => root.unmount()));
  const cache = new detailCache.DetailCache(4, 60_000, (r) => r.status === "ok");
  let tree;
  function Host() {
    tree = SteamReviewsPanel({ appId: 42, cache, reviewPercent: 90, reviewCount: 100, reviewLabel: "Very Positive" });
    return null;
  }
  await act(async () => root.render(React.createElement(Host)));
  const allNodes = (e) => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(allNodes)] : [];
  const card = allNodes(tree).find((n) => n.props.className === "dwb-review-card");
  assert.ok(card);
  assert.equal(typeof card.props.onActivate, "function");
  assert.equal(card.props.tabIndex, -1);
  assert.equal(card.props.onOKActionDescription, undefined);

  // Tall review card scrolls inside content before moving to the next card
  const content = {
    scrollTop: 100,
    scrollHeight: 1200,
    clientHeight: 400,
    getBoundingClientRect: () => ({ top: 0, bottom: 400, height: 400 }),
  };
  const tallCard = {
    matches: (s) => s.includes(".dwb-review-card"),
    closest: (s) => (s.includes(".dwb-review-card") ? tallCard : null),
    getBoundingClientRect: () => ({ top: 0, bottom: 720, height: 720 }),
  };
  const navRoot = {
    contains: (el) => el === tallCard,
    querySelector: (s) => (s === ".dwb-details-content" ? content : null),
    ownerDocument: { activeElement: null },
  };
  assert.equal(scrollLongControl(navRoot, tallCard, 1), true);
  assert.ok(content.scrollTop > 100);

  // Spotlight quotes filter spam/short noise and interleave Steam & Metacritic
  const quotes = buildSpotlightQuotes(
    {
      status: "ok",
      summary: null,
      cursor: null,
      hasMore: false,
      reviews: [
        { id: "ascii", recommended: true, text: "███████████████████████", createdAt: 1, playtimeHours: 5, playtimeAtReviewHours: null, votesUp: 99, votesFunny: 0, earlyAccess: false, receivedFree: false, steamDeck: false },
        { id: "s1", recommended: true, text: "Tight combat loop and crisp 60fps performance throughout the whole campaign.", createdAt: 1, playtimeHours: 34.5, playtimeAtReviewHours: null, votesUp: 40, votesFunny: 0, earlyAccess: false, receivedFree: false, steamDeck: true },
        { id: "s2", recommended: false, text: "Great art direction, though the pacing slows down noticeably in the final third.", createdAt: 1, playtimeHours: 18, playtimeAtReviewHours: null, votesUp: 12, votesFunny: 0, earlyAccess: false, receivedFree: false, steamDeck: false },
      ],
    },
    {
      status: "ok",
      kind: "critic",
      pageUrl: "https://www.metacritic.com/game/example",
      summary: null,
      reviews: [
        { id: "m1", source: "PC Gamer", author: null, score: 92, quote: "A benchmark action roguelike with relentless style.", date: null, url: null, spoiler: false, platform: "PC" },
        { id: "m2", source: "IGN", author: null, score: 90, quote: "Impossible to put down on handheld or desktop.", date: null, url: null, spoiler: false, platform: "PC" },
      ],
    }
  );
  assert.deepEqual(quotes.map((q) => q.id), ["steam:s1", "mc:m1", "steam:s2", "mc:m2"]);
});
