import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import * as utils from "../src/utils.ts";
import { detailCache, load, mount } from "./harness.mjs";

function captureTimers(t) {
  const timers = new Set();
  const original = [window.setTimeout, window.clearTimeout];
  window.setTimeout = (fn, delay) => { timers.add(fn); fn.delay = delay; return fn; };
  window.clearTimeout = fn => timers.delete(fn);
  t.after(() => { [window.setTimeout, window.clearTimeout] = original; });
  return timers;
}

test("Overview ignores old media after switching games and works without ProtonDB", async t => {
  const view = await mount(t, { ready: true, count: 2 });
  const pending = [];
  const timers = captureTimers(t);
  const { GameOverview } = load("GameOverview.tsx", {
    react: React, "./utils": utils, "@decky/api": { call(method, id, country, source) {
      const request = Promise.withResolvers();
      pending.push({ method, id, country, source, ...request });
      return request.promise;
    } },
  });
  const profiles = new detailCache.DetailCache(16, 120000);
  let tree;
  function Overview({ game }) {
    tree = GameOverview.type({ game, country: "GB", cinema: false, autoplay: false, profiles });
    return null;
  }
  const show = async game => {
    await view.render(React.createElement(Overview, { key: game.appId, game }));
    assert.deepEqual(pending.filter(p => p.id === game.appId).map(p => p.source), ["media"]);
    for (const timer of timers) timer();
  };
  await show({ ...view.games[0], tags: ["Action"] });
  const firstTimer = [...timers][0];
  await view.render(React.createElement(Overview, { key: 1, game: { ...view.games[0], tags: ["Action"] } }));
  assert.equal([...timers][0], firstTimer, "cloning tags should not restart the profile timer");
  await show(view.games[1]);
  assert.equal(pending.filter(p => p.source === "media").length, 2);
  assert.equal(pending.filter(p => p.source === "deck").length, 0);
  await act(async () => {
    for (const p of pending.filter(p => p.id === 2)) {
      if (p.source === "proton") p.reject(new Error("offline"));
      else p.resolve(p.source === "media" ? { screenshots: ["second"], genres: ["Indie"] } : {});
    }
  });
  await act(async () => {
    for (const p of pending.filter(p => p.id === 1)) p.resolve({ screenshots: ["first"] });
  });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const gallery = nodes(tree).find(el => el.type.name === "Gallery");
  assert.deepEqual(gallery.props.data.screenshots, ["second"]);
  assert.deepEqual(gallery.props.data.genres, ["Indie"]);
  assert.equal(gallery.props.data.tier, undefined);
  assert.ok(nodes(tree).some(n => n.props["aria-label"]?.includes("ProtonDB Unrated")));
});

test("Overview keeps store information below the player and expands tags independently", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const profiles = new detailCache.DetailCache(4, 60000);
  const game = { ...view.games[0], publishers: ["Studio A"], tags: ["RPG", "Dungeon", "Deckbuilder", "Magic", "Co-op", "Fantasy"] };
  await profiles.load("GB:1:media", async () => ({ description: "Explore", genres: ["RPG"],
    features: ["Steam Cloud", "Steam Achievements", "Controller", "Remote Play", "Workshop"] }));
  let tree;
  function Overview() {
    tree = GameOverview.type({ game, profiles, release: "May 2025", country: "GB", facts: "Verified" });
    return null;
  }
  await view.render(React.createElement(Overview));
  const children = node => React.Children.toArray(node.props.children);
  const text = node => React.isValidElement(node) ? children(node).map(text).join(" ") : String(node);
  const [cards, info] = children(tree);
  assert.equal(cards.props.className, "dwb-showcase");
  assert.equal(info.props.className, "dwb-game-info");
  assert.match(text(cards), /Explore.*Verified/);
  assert.doesNotMatch(text(cards), /Studio A|Steam Cloud|May 2025|Fantasy/);
  assert.match(text(info), /Studio A.*May 2025.*RPG.*Steam Cloud.*Steam Achievements/);
  assert.doesNotMatch(text(info), /Workshop|Fantasy/);
  await act(async () => children(info).at(-1).props.onClick());
  assert.match(text(children(tree)[1]), /Fantasy.*Workshop/);
  assert.doesNotMatch(text(children(tree)[0]), /Read more/);
});

test("Description fits full lines, reserving Read more only on overflow and remeasuring after resize", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const profiles = new detailCache.DetailCache(4, 60000);
  const game = { ...view.games[0], shortDescription: "A game about sailing" };
  await profiles.load("GB:1:media", async () => ({}));
  let resize, tree, available = 160, natural = 160;
  const observed = new Set();
  const previous = [window.ResizeObserver, window.getComputedStyle];
  window.getComputedStyle = () => ({ lineHeight: "20px" });
  window.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe(node) { observed.add(node); }
    disconnect() { observed.clear(); }
  };
  t.after(() => { [window.ResizeObserver, window.getComputedStyle] = previous; });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const find = name => nodes(tree).find(n => n.props.className === name);
  const height = () => find("dwb-copy-clip").props.style.maxHeight;
  function Preview() {
    tree = GameOverview.type({ game, profiles, country: "GB" });
    find("dwb-description").ref.current = { getBoundingClientRect: () => ({ height: available }) };
    find("dwb-copy-clip").props.children.ref.current = { getBoundingClientRect: () => ({ height: natural }) };
    return null;
  }
  await view.render(React.createElement(Preview));
  assert.equal(observed.size, 2);
  assert.equal(find("dwb-about"), undefined, "an exact fit needs no toggle");
  available = 139;
  await act(async () => resize());
  assert.equal(height(), 100, "five whole lines plus one for the toggle");
  assert.equal(find("dwb-about").props.children, "Read more");
  await act(async () => find("dwb-about").props.onActivate());
  assert.equal(height(), undefined);
  assert.equal(find("dwb-about").props.children, "Show less");
  available = 150;
  await act(async () => find("dwb-about").props.onActivate());
  assert.equal(height(), 120);
  natural = 120;
  await act(async () => resize());
  assert.equal(height(), undefined);
  assert.equal(find("dwb-about"), undefined);
  await view.unmount();
  assert.equal(observed.size, 0);
});

test("Details cache shares requests, retries failures and evicts old entries", async () => {
  const cache = new detailCache.DetailCache(2, 60000);
  const pending = Promise.withResolvers();
  const first = cache.load("GB:1", () => pending.promise);
  assert.equal(cache.load("GB:1", () => assert.fail("duplicate lookup")), first);
  pending.resolve(42);
  await first;
  assert.equal(cache.peek("GB:1"), 42);
  await assert.rejects(cache.load("US:1", async () => { throw new Error("offline"); }));
  await cache.load("US:1", async () => 12);
  assert.equal(cache.peek("US:1"), 12);
  await cache.load("GB:2", async () => 10);
  assert.equal(cache.peek("GB:1"), undefined);
  const expired = new detailCache.DetailCache(1, 0);
  await expired.load("key", async () => 1);
  assert.equal(expired.peek("key"), undefined);
});

test("Overview joins adjacent media prefetch, reuses it on return and cancels obsolete work", async t => {
  const view = await mount(t, { ready: true, count: 4 });
  const timers = captureTimers(t);
  const profiles = new detailCache.DetailCache(12, 120000);
  const calls = [];
  const second = Promise.withResolvers();
  const { GameOverview } = load("GameOverview.tsx", {
    react: React, "./utils": utils, "@decky/api": { call: async (_, id, country, source) => {
      calls.push([id, country, source]);
      if (source !== "media") return {};
      if (id === 2) return second.promise;
      return { screenshots: [country + id] };
    } },
  });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const frames = [];
  function Overview({ id, country }) {
    const tree = GameOverview.type({ game: view.games[id - 1], profiles, country,
      nextId: id + 1, previousId: id === 1 ? 4 : id - 1 });
    frames.push(nodes(tree).find(n => n.type.name === "Gallery")?.props.data.screenshots[0]);
    return null;
  }
  const show = (id, country = "GB") => view.render(React.createElement(Overview, { key: country + id, id, country }));
  await show(1);
  assert.deepEqual(calls, [[1, "GB", "media"]]);
  await act(async () => { for (const fn of timers) void fn(); });
  assert.equal(calls.at(-1)[0], 2);
  await show(2);
  assert.equal(frames.at(-1), undefined);
  await act(async () => second.resolve({ screenshots: ["GB2"] }));
  assert.equal(frames.at(-1), "GB2");
  assert.deepEqual(calls.filter(c => c[2] === "media").map(c => c[0]), [1, 2]);
  frames.length = 0;
  await show(1);
  assert.deepEqual(frames, ["GB1"], "no loading frame or extra render on a warm switch");
  await show(1, "US");
  assert.equal(frames.at(-1), "US1");
  await view.unmount();
  assert.equal(timers.size, 0);
});

test("Overview skips offers for games passed over and uses cached deals on return", async t => {
  const view = await mount(t, { ready: true, count: 3 });
  const timers = captureTimers(t);
  let tree;
  function Details() {
    tree = view.GameDetailsPage({ game: view.games[0], games: view.games, country: "GB" });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const click = label => act(async () => nodes(tree).find(n => n.props["aria-label"] === label).props.onClick());
  const requests = () => view.pending.filter(p => p.method === "get_game_deals");
  await view.render(React.createElement(Details));
  await act(async () => requests()[0].resolve({ itadConfigured: false, deals: [] }));
  await click("Next game");
  await click("Next game");
  await act(async () => { for (const fn of timers) fn(); });
  assert.deepEqual(requests().map(p => p.args[0]), [1, 3]);
  await click("Previous game");
  await click("Previous game");
  assert.equal(nodes(tree).find(n => n.props.className === "dwb-detail-name").props.children, "Game 1");
  assert.equal(nodes(tree).find(n => n.props.listing).props.loading, false);
  assert.equal(requests().length, 2);
});

test("A stalled DASH trailer falls back, plays at first frame and releases the player", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const timers = captureTimers(t);
  const original = [globalThis.document, window.MediaSource];
  globalThis.document = new EventTarget();
  window.MediaSource = class {};
  t.after(() => { [globalThis.document, window.MediaSource] = original; });
  let plays = 0, destroys = 0, settings, initialized;
  const video = Object.assign(new EventTarget(), {
    play: async () => { plays++; }, pause() {}, load() {}, removeAttribute() { delete this.src; },
  });
  const player = {
    updateSettings(value) { settings = value; }, on() {},
    initialize(_, url) { initialized = url; }, destroy() { destroys++; },
  };
  const MediaPlayer = Object.assign(() => ({ create: () => player }), { events: { ERROR: "error" } });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils, dashjs: { MediaPlayer } });
  const profiles = new detailCache.DetailCache(4, 60000);
  const sources = ["https://example.com/first.mpd", "https://example.com/second.webm"];
  await profiles.load("GB:1:media", async () => ({ trailers: [{ name: "Trailer", sources }] }));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  function Preview() {
    const tree = GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay: true });
    const gallery = nodes(tree).find(n => n.type.name === "Gallery");
    const trailer = nodes(gallery.type(gallery.props)).find(n => n.type.name === "TrailerVideo");
    nodes(trailer.type(trailer.props)).find(n => n.type === "video").ref.current = video;
    return null;
  }
  await view.render(React.createElement(Preview));
  assert.equal(initialized, sources[0]);
  assert.ok(settings.streaming.abr.limitBitrateByPortal);
  const timeout = [...timers].find(fn => fn.delay === 6000);
  await act(async () => timeout());
  assert.equal(destroys, 1);
  assert.equal(video.src, sources[1]);
  await act(async () => { video.dispatchEvent(new Event("loadeddata")); });
  assert.equal(plays, 1);
  assert.ok(![...timers].some(fn => fn.delay === 15000));
  await view.unmount();
  assert.equal(video.src, undefined);
  assert.equal(timers.size, 0);
});

test("Trailers try the DASH codec Steam's browser can decode first", () => {
  const { orderTrailerSources } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const base = "https://video.akamai.steamstatic.com/store_trailers/1/2/";
  const h264 = base + "dash_h264.mpd?t=1", av1 = base + "dash_av1.mpd?t=1", hls = base + "hls_264_master.m3u8";
  const webm = base + "movie_max.webm";
  // Steam's client in late 2026: MediaSource has AV1 but no H.264.
  const noH264 = { isTypeSupported: type => type.includes("av01") };
  assert.deepEqual(orderTrailerSources([h264, av1, hls], noH264), [av1, hls, h264]);
  assert.deepEqual(orderTrailerSources([webm, h264, av1], noH264), [webm, av1, h264]);
  assert.deepEqual(orderTrailerSources([h264, av1, hls], { isTypeSupported: () => true }), [h264, av1, hls]);
  assert.deepEqual(orderTrailerSources([h264, av1], {}), [h264, av1], "keeps the order when the browser can't say");
  assert.deepEqual(orderTrailerSources([h264, av1], undefined), [h264, av1]);
});

test("A trailer that loads with sound but no picture moves on to the next format", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  captureTimers(t);
  const original = [globalThis.document, window.MediaSource];
  globalThis.document = new EventTarget();
  window.MediaSource = class { static isTypeSupported(type) { return type.includes("av01"); } };
  t.after(() => { [globalThis.document, window.MediaSource] = original; });
  let plays = 0, destroys = 0;
  const initialized = [];
  const video = Object.assign(new EventTarget(), {
    videoWidth: 0, videoHeight: 0,
    play: async () => { plays++; }, pause() {}, load() {}, removeAttribute() { delete this.src; },
  });
  const player = {
    updateSettings() {}, on() {}, initialize(_, url) { initialized.push(url); }, destroy() { destroys++; },
  };
  const MediaPlayer = Object.assign(() => ({ create: () => player }), { events: { ERROR: "error" } });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils, dashjs: { MediaPlayer } });
  const profiles = new detailCache.DetailCache(4, 60000);
  const h264 = "https://example.com/dash_h264.mpd", av1 = "https://example.com/dash_av1.mpd";
  await profiles.load("GB:1:media", async () => ({ trailers: [{ name: "Trailer", sources: [h264, av1] }] }));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  function Preview() {
    const tree = GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay: true });
    const gallery = nodes(tree).find(n => n.type.name === "Gallery");
    const trailer = nodes(gallery.type(gallery.props)).find(n => n.type.name === "TrailerVideo");
    nodes(trailer.type(trailer.props)).find(n => n.type === "video").ref.current = video;
    return null;
  }
  await view.render(React.createElement(Preview));
  assert.deepEqual(initialized, [av1], "AV1 first, because this browser reports no H.264");
  await act(async () => { video.dispatchEvent(new Event("loadeddata")); });
  assert.equal(plays, 0, "sound alone doesn't count as playing");
  assert.equal(destroys, 1);
  assert.deepEqual(initialized, [av1, h264]);
  Object.assign(video, { videoWidth: 640, videoHeight: 360 });
  await act(async () => { video.dispatchEvent(new Event("loadeddata")); });
  assert.equal(plays, 1);
  await view.unmount();
});

test("Scrolling to prices pauses the video without resetting it or undoing manual pause", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const original = [globalThis.document, window.IntersectionObserver];
  globalThis.document = new EventTarget();
  t.after(() => { [globalThis.document, window.IntersectionObserver] = original; });
  let notify, observed, disconnected = false, playCount = 0;
  window.IntersectionObserver = class {
    constructor(callback, options) {
      notify = callback;
      assert.equal(options.threshold, .5);
    }
    observe(element) { observed = element; }
    disconnect() { disconnected = true; }
  };
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, paused: true,
    play: async () => { playCount++; video.paused = false; },
    pause() { this.paused = true; }, load() {}, removeAttribute() { delete this.src; },
  });
  const profiles = new detailCache.DetailCache(4, 60000);
  const url = "https://example.com/trailer.webm";
  await profiles.load("GB:1:media", async () => ({ trailers: [{ name: "Trailer", sources: [url] }] }));
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  let toggle, ended;
  function Preview() {
    const tree = GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay: true });
    const gallery = nodes(tree).find(n => n.type.name === "Gallery");
    const player = nodes(gallery.type(gallery.props));
    toggle = player.find(n => n.props.className === "dwb-screen").props.onClick;
    const trailer = player.find(n => n.type.name === "TrailerVideo");
    const element = nodes(trailer.type(trailer.props)).find(n => n.type === "video");
    element.ref.current = video;
    ended = element.props.onEnded;
    return null;
  }
  const scroll = ratio => act(async () => notify([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]));
  await view.render(React.createElement(Preview));
  assert.equal(observed, video);
  await scroll(0);
  await act(async () => { video.dispatchEvent(new Event("loadeddata")); });
  assert.equal(playCount, 0);
  await scroll(1);
  assert.equal(playCount, 1);
  video.currentTime = 24;
  await scroll(.4);
  assert.equal(video.paused, true);
  await scroll(.8);
  assert.equal(playCount, 2);
  assert.equal(video.currentTime, 24);
  assert.equal(video.src, url);
  await act(async () => toggle());
  await scroll(0);
  await scroll(1);
  assert.equal(video.paused, true);
  assert.equal(playCount, 2);
  await act(async () => toggle());
  await act(async () => ended());
  await scroll(0);
  await scroll(1);
  assert.equal(playCount, 3);
  await view.unmount();
  assert.equal(disconnected, true);
});

test("Status buttons show Valve and ProtonDB ratings and still open checks and reports", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const profiles = new detailCache.DetailCache(8, 60000);
  await profiles.load("GB:1:media", async () => ({}));
  await profiles.load("GB:1:proton", async () => ({ tier: "Gold" }));
  let tree, report;
  const { GameOverview } = load("GameOverview.tsx", {
    react: React, "./utils": utils, "./steamClient": { openWebUrl: url => { report = url; } },
    "@decky/api": { call: async () => ({ category: 3, checks: [{ text: "Works", passed: true }] }) },
  });
  const game = { ...view.games[0], deckCategory: 2, tags: ["Puzzle"] };
  function Overview() {
    tree = GameOverview.type({ game, country: "GB", profiles });
    return null;
  }
  await view.render(React.createElement(Overview));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const buttons = () => React.Children.toArray(nodes(tree).find(n => n.props.className === "dwb-deck-links").props.children);
  const [deck, proton] = buttons();
  assert.equal(React.Children.toArray(deck.props.children).at(-1), "Playable");
  assert.equal(React.Children.toArray(proton.props.children).at(-1), "Gold");
  assert.notEqual(deck.props.style["--status"], proton.props.style["--status"]);
  proton.props.onClick();
  assert.equal(report, "https://www.protondb.com/app/1?device=steamDeck");
  await act(async () => deck.props.onClick());
  assert.ok(nodes(tree).some(n => n.props.className === "dwb-checks"));
  assert.equal(buttons()[0].props["aria-expanded"], true);
  await act(async () => buttons()[0].props.onClick());
  assert.equal(buttons()[0].props["aria-expanded"], false);
  assert.equal(React.Children.toArray(buttons()[0].props.children).at(-1), "Verified");
});

test("Media focus previews full screenshots and respects trailer autoplay and pause", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const profiles = new detailCache.DetailCache(4, 60000);
  await profiles.load("GB:1:media", async () => ({
    trailers: [{ name: "Launch", poster: "poster", sources: ["movie"] }],
    screenshots: ["full1", "full2"], thumbnails: ["small1", "small2"], description: "Explore",
  }));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const mediaRef = { current: null };
  let overview, player, action;
  const onPlayAction = label => { action = label; };
  function Preview({ autoplay = false }) {
    overview = nodes(GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay, mediaRef, onPlayAction }));
    const gallery = overview.find(n => n.type.name === "Gallery");
    player = nodes(gallery.type(gallery.props));
    return null;
  }
  await view.render(React.createElement(Preview));
  const thumbs = () => player.filter(n => n.props.className === "dwb-media-thumb");
  assert.ok(!overview.some(n => n.props.className === "dwb-detail-name"), "the pinned title is not duplicated in the synopsis");
  assert.deepEqual(thumbs().map(n => nodes(n).find(c => c.type === "img").props.src), ["poster", "small1", "small2"]);
  await act(async () => thumbs()[1].props.onGamepadFocus());
  assert.ok(player.some(n => n.props.src === "full1"));
  await act(async () => thumbs()[2].props.onGamepadFocus());
  assert.ok(player.some(n => n.props.src === "full2"));
  assert.equal(thumbs()[2].props["aria-current"], true);
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.ok(player.some(n => n.props.src === "poster"));
  const trailer = () => player.find(n => n.type.name === "TrailerVideo");
  assert.equal(trailer(), undefined);
  await act(async () => thumbs()[0].props.onClick());
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.equal(trailer().props.playing, true);
  await view.render(React.createElement(Preview, { autoplay: true }));
  await act(async () => thumbs()[1].props.onGamepadFocus());
  assert.equal(trailer(), undefined);
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.equal(trailer().props.playing, true);
  await act(async () => trailer().props.onPlaying(false));
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.equal(trailer().props.playing, false);
  assert.deepEqual(player.filter(n => n.type?.name === "ButtonHint").map(n => n.props.button), ["LT", "RT"]);
  assert.equal(action, "Play trailer");
  await act(async () => mediaRef.current.togglePlayback());
  assert.equal(action, "Pause trailer");
  await act(async () => mediaRef.current.togglePlayback());
  assert.equal(trailer().props.playing, false);
  await act(async () => mediaRef.current.step(-1));
  assert.equal(action, undefined);
  assert.ok(player.some(n => n.props.src === "full2"));
  await act(async () => mediaRef.current.step(1));
  assert.equal(trailer().props.playing, true);
});

for (const scenario of ["native", "unavailable", "late"]) {
  test(`DASH import respects the active trailer source (${scenario})`, async t => {
    const view = await mount(t, { ready: true, count: 1 });
    const timers = captureTimers(t);
    const original = [globalThis.document, window.MediaSource];
    globalThis.document = new EventTarget();
    window.MediaSource = class {};
    t.after(() => { [globalThis.document, window.MediaSource] = original; });
    let imports = 0, created = 0;
    const deferred = Promise.withResolvers();
    const video = Object.assign(new EventTarget(), {
      pause() {}, load() {}, removeAttribute() { delete this.src; },
    });
    const { GameOverview } = load("GameOverview.tsx", {
      get dashjs() {
        imports++;
        if (scenario === "unavailable") throw new Error("Asset unavailable");
        return Object.assign(deferred.promise, { __esModule: true });
      },
    });
    const profiles = new detailCache.DetailCache(4, 60000);
    const direct = "https://example.com/native.mp4";
    const sources = scenario === "native" ? [direct] : ["https://example.com/first.mpd", direct];
    await profiles.load("GB:1:media", async () => ({ trailers: [{ name: "Trailer", sources }] }));
    const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
    function Preview() {
      const tree = GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay: true });
      const gallery = nodes(tree).find(n => n.type.name === "Gallery");
      const trailer = nodes(gallery.type(gallery.props)).find(n => n.type.name === "TrailerVideo");
      nodes(trailer.type(trailer.props)).find(n => n.type === "video").ref.current = video;
      return null;
    }
    await view.render(React.createElement(Preview));
    assert.equal(imports, scenario === "native" ? 0 : 1);
    if (scenario === "late") {
      assert.equal(video.src, undefined);
      await act(async () => [...timers].find(fn => fn.delay === 6000)());
      await act(async () => deferred.resolve({ MediaPlayer() { created++; } }));
    }
    assert.equal(created, 0);
    assert.equal(video.src, direct);
    await view.unmount();
  });
}
