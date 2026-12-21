import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { updateSession } from "../src/browserSession.ts";
import { mount } from "./harness.mjs";

for (const first of ["hltb", "metacritic"]) {
  test("keeps both metadata sources when " + first + " resolves first", async (t) => {
    const view = await mount(t, { showMc: true });
    for (const source of [first, first === "hltb" ? "metacritic" : "hltb"]) {
      assert.equal(await view.finish(source) + await view.finish(source), 30);
    }
    assert.equal(view.pending.length, 0);
    assert.equal(view.items().filter((g) => g.hltb?.mainHours === 5 && g.metacriticScore === 95).length, 30);
  });
}

test("Discover verifies every displayed card even if the first batches exclude nothing", async (t) => {
  const view = await mount(t, { tab: "discover", ready: true });
  assert.equal(new Set(view.checked).size, 30);
  assert.equal(view.items().length, 29);
  assert.ok(!view.items().some((g) => g.appId === 27));
  assert.equal(view.pending.length, 0);
});

for (const tab of ["hot_deals", "calendar"]) {
  test("skips hidden wishlist enrichment on " + tab, async (t) => {
    const view = await mount(t, { tab });
    assert.equal(view.pending.length, 0);
  });
}

test("a length filter scans beyond the empty result set and refreshes stale times", async (t) => {
  const view = await mount(t, { ready: true, stale: true, length: "short" });
  assert.equal(view.items()[0].hltb.mainHours, 12);
  await view.finish("hltb");
  await view.finish("hltb");
  assert.equal(view.items().filter((g) => g.hltb.mainHours === 5).length, 30);
  assert.equal(view.pending.length, 0);
});

test("failed metadata batches advance without a retry loop", async (t) => {
  const view = await mount(t, { showMc: true });
  await view.finish("hltb", true);
  await view.finish("hltb");
  assert.equal(view.items().filter((g) => g.hltb).length, 15);
  assert.deepEqual(view.pending.map((r) => r.method), ["fetch_metacritic_batch"]);
});

test("transient HLTB failures retry twice per game and reset when Discover refreshes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = await mount(t, { tab: "discover", count: 1 });
  const fail = async (retryAfter) => {
    const request = view.pending.shift();
    assert.equal(request?.method, "fetch_hltb_batch");
    await act(async () => request.resolve({ results: {
      1: { status: "error", transient: true, retryAfter },
    } }));
    assert.equal(view.pending.length, 0);
  };
  const tick = ms => act(async () => t.mock.timers.tick(ms));
  await fail(5);
  await tick(4999);
  assert.equal(view.pending.length, 0);
  await tick(1);
  await fail();
  await tick(120000);
  await fail();
  await tick(120000);
  assert.equal(view.pending.length, 0);

  view.props.refreshNonce++;
  await view.render();
  await fail();
  await tick(120000);
  assert.equal(await view.finish("hltb"), 1);
});

test("Discover ignores late responses after a refresh replaces the list", async (t) => {
  const view = await mount(t, { tab: "discover", showMc: true });
  view.games.splice(0, view.games.length, {
    ...view.games[0], hltb: { status: "ok", mainHours: 12 },
    metacriticLoaded: true, metacriticScore: 82,
  });
  view.props.refreshNonce++;
  await view.render();
  await view.finish("hltb");
  await view.finish("metacritic");
  assert.equal(view.items().length, 1);
  assert.equal(view.items()[0].hltb.mainHours, 12);
  assert.equal(view.items()[0].metacriticScore, 82);
  assert.equal(view.pending.length, 0);
});

test("only one extra row is prefetched on idle and pending callbacks cancel on unmount", async (t) => {
  const idle = new Set();
  window.requestIdleCallback = (fn) => { idle.add(fn); return fn; };
  window.cancelIdleCallback = (fn) => idle.delete(fn);
  t.after(() => {
    delete window.requestIdleCallback;
    delete window.cancelIdleCallback;
  });
  const view = await mount(t, { count: 60, showMc: true });
  for (const source of ["hltb", "metacritic"]) {
    await view.finish(source);
    await view.finish(source);
  }
  assert.equal(view.pending.length, 0);
  assert.equal(idle.size, 2);
  await act(async () => {
    const [start] = idle;
    idle.delete(start);
    start();
  });
  const [prefetch] = view.pending;
  assert.deepEqual(prefetch.args[0].map((g) => g.appId ?? g), [31, 32, 33]);
  assert.equal(idle.size, 1);
  await view.unmount();
  assert.equal(idle.size, 0);
});

test("details page joins pending lookups and receives metadata before store prices", async (t) => {
  const view = await mount(t);
  const received = [];
  const modalProps = {
    game: view.games[0], country: "US",
    onHltbLoaded: (id, data) => received.push(data.mainHours),
    onMetacriticLoaded: (id, data) => received.push(data.score),
  };
  function Modal() {
    view.GameDetailsPage(modalProps);
    return null;
  }
  await view.render(React.createElement(Modal));
  assert.equal(view.pending.length, 3);
  const price = view.pending.find((req) => req.method === "get_game_deals");
  assert.equal(price.args[3], false);
  await view.finish("metacritic");
  await view.finish("hltb");
  assert.deepEqual(received, [95, 5]);
  await act(async () => price.resolve({ deals: [], itadConfigured: true }));
});

test("skips hidden Metacritic requests on Wishlist and Discover when field and filter are off", async (t) => {
  const wishlist = await mount(t, { tab: "wishlist", showMc: false });
  assert.deepEqual(wishlist.pending.map((r) => r.method), ["fetch_hltb_batch"]);
  await wishlist.unmount();
  const discover = await mount(t, { tab: "discover", showMc: false });
  assert.deepEqual(discover.pending.map((r) => r.method), ["fetch_hltb_batch"]);
});

test("Discover respects disabled autoFetchHltb even when sorted by Shortest to Beat", async (t) => {
  const view = await mount(t, { tab: "discover", autoFetchHltb: false, order: "hltb_asc", showMc: false });
  assert.equal(view.pending.length, 0);
});

test("Wishlist keeps country and both active scans visible together, then removes completed scans", async t => {
  const view = await mount(t, { length: "short", count: 6, showMc: true });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  // The summary sits in the toolbar's bottom bar, beside the filters and tools.
  const summary = () => {
    const toolbar = nodes(view.page).find(n => n.type.name === "BrowserToolbar");
    return nodes(toolbar.type(toolbar.props)).find(n => n.props.className === "dwb-summary");
  };
  const progress = () => nodes(summary()).find(n => n.props.className === "dwb-scan-status")?.props.children;
  await act(async () => updateSession({ sortMode: "metacritic" }));
  const [text] = React.Children.toArray(summary().props.children);
  assert.ok(React.Children.toArray(text.props.children).includes(" · US"));
  assert.equal(progress(), "Checking playtimes · Scanning MC 0/6");
  await view.finish("hltb");
  assert.equal(progress(), "Scanning MC 0/6");
  await view.finish("metacritic");
  assert.equal(progress(), undefined);
});
