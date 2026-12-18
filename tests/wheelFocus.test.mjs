import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { load } from "./harness.mjs";

const MOUSE = 3;
const GAMEPAD = 1;

function setup(nav) {
  return load("wheelFocus.ts", { react: React, "@decky/ui": { getFocusNavController: () => nav } });
}

function steam(source = GAMEPAD) {
  const calls = [];
  const nav = {
    NavigationSource: { Value: { eActivationSourceType: source } },
    ChangeNavigationSource(type, index) {
      calls.push([type, index]);
      nav.NavigationSource.Value = { eActivationSourceType: type };
      return true;
    },
  };
  return { nav, calls };
}

test("a wheel scroll switches Steam to mouse mode once so the selection outline hides", () => {
  const { nav, calls } = steam();
  const { hideFocusOnWheel } = setup(nav);
  hideFocusOnWheel({ deltaX: 0, deltaY: 0 });
  assert.deepEqual(calls, [], "a zero-distance wheel event is not a scroll");
  hideFocusOnWheel({ deltaX: 0, deltaY: 120 });
  hideFocusOnWheel({ deltaX: 0, deltaY: 120 });
  hideFocusOnWheel({ deltaX: -40, deltaY: 0 });
  assert.deepEqual(calls, [[MOUSE, -1]]);
});

test("wheel scrolling never breaks when Steam's focus controller is missing or changed", () => {
  assert.doesNotThrow(() => setup(undefined).hideFocusOnWheel({ deltaX: 0, deltaY: 1 }));
  assert.doesNotThrow(() => setup({}).hideFocusOnWheel({ deltaX: 0, deltaY: 1 }));
  const broken = { ChangeNavigationSource() { throw new Error("renamed"); } };
  assert.doesNotThrow(() => setup(broken).hideFocusOnWheel({ deltaX: 0, deltaY: 1 }));
});

test("each Steam window gets one passive wheel listener that stays until the last user closes", () => {
  const { nav } = steam();
  const { watchWheel, hideFocusOnWheel } = setup(nav);
  const log = [];
  const view = {
    addEventListener: (type, fn, options) => log.push(["add", type, fn, options]),
    removeEventListener: (type, fn, options) => log.push(["remove", type, fn, options]),
  };
  const page = watchWheel(view);
  const settings = watchWheel(view);
  assert.deepEqual(log, [["add", "wheel", hideFocusOnWheel, { capture: true, passive: true }]]);
  settings();
  settings();
  assert.equal(log.length, 1, "closing Settings keeps the browser's listener, even if cleanup runs twice");
  page();
  assert.deepEqual(log[1], ["remove", "wheel", hideFocusOnWheel, { capture: true }]);
  watchWheel(view)();
  assert.equal(log.length, 4, "a later window user installs a fresh listener");
});
