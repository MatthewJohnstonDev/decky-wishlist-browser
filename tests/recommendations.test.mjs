import assert from "node:assert/strict";
import test from "node:test";
import { createRecommender, recommend } from "../src/discovery.ts";
import { makeGame } from "./gameFixture.mjs";

test("createRecommender matches recommend(), caches across metadata updates, and invalidates on tag changes", () => {
  const manyTags = [
    "Roguelike", "Deckbuilding", "Turn-Based", "Tactical",
    "Card Battler", "Dungeon Crawler", "Isometric", "Stealth",
  ];
  const sourceA = makeGame({ appId: 1, name: "Source A", tags: manyTags, priority: 1 });
  const sourceB = makeGame({ appId: 2, name: "Source B", tags: ["Farming Sim", "Life Sim", "Automation"] });
  const cand1 = makeGame({ appId: 101, name: "Cand 1", tags: [...manyTags] });
  const cand2 = makeGame({ appId: 102, name: "Cand 2", tags: ["Farming Sim", "Life Sim", "Management"] });
  const candSandbox = makeGame({ appId: 103, name: "Sandbox Only", tags: ["Sandbox", "Crafting", "Building", "Survival"] });
  const feedback = [{ appId: 3, name: "Liked", tags: ["Farming Sim", "Life Sim"], direction: 1 }];

  const direct = recommend([cand1, cand2, candSandbox], [sourceA, sourceB], feedback);
  const recommender = createRecommender([sourceA, sourceB], feedback);
  const first = recommender.rank([cand1, cand2, candSandbox]);
  assert.deepEqual(first.map(m => [m.game.appId, m.source.appId, m.shared]),
    direct.map(m => [m.game.appId, m.source.appId, m.shared]));
  assert.equal(first.length, 2);

  // Metadata-only update (new game object, same tags reference) reuses match and surfaces new game object
  const cand1Updated = { ...cand1, hltb: { status: "ok", gameName: "Cand 1", mainHours: 14, mainExtraHours: null, completionistHours: null, allStylesHours: null, cached: true } };
  const second = recommender.rank([cand1Updated, cand2]);
  const updatedMatch = second.find(m => m.game.appId === 101);
  assert.equal(updatedMatch?.game, cand1Updated);
  assert.equal(updatedMatch?.score, first.find(m => m.game.appId === 101)?.score);

  // Changing tags invalidates the cached match for that appId
  const cand1Changed = { ...cand1, tags: ["Unrelated Niche Tag"] };
  assert.equal(recommender.match(cand1Changed), null);
});
