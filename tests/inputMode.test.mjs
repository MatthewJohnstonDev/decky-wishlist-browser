import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inputMode } from "./harness.mjs";

const { ButtonHint, KEYBOARD_KEYS, getInputMode, hintLabel, modeForSource, setInputMode, watchInputMode } = inputMode();

/** A Steam window with just enough DOM for the input listeners. */
function fakeWindow() {
  const listeners = new Map();
  const attributes = new Map();
  const view = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type),
    document: { documentElement: {
      setAttribute: (key, value) => attributes.set(key, value),
      removeAttribute: key => attributes.delete(key),
    } },
  };
  const fire = (type, event = {}) => listeners.get(type)?.(event);
  return { view, listeners, attributes, fire };
}

test("Steam's navigation sources map to controller, keyboard or pointer hints", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, undefined].map(modeForSource),
    [null, "controller", "keyboard", "pointer", "pointer", "controller", "controller", null]);
  // Steam's keyboard simulator in Gaming Mode.
  assert.deepEqual([KEYBOARD_KEYS.LB, KEYBOARD_KEYS.RB, KEYBOARD_KEYS.LT, KEYBOARD_KEYS.RT, KEYBOARD_KEYS.Y],
    ["F6", "F7", "Shift F6", "Shift F7", "F4"]);
  assert.equal(hintLabel("RB", "controller"), "RB");
  assert.equal(hintLabel("RB", "keyboard"), "F7");
  assert.equal(hintLabel("RB", "pointer"), null);
});

test("ButtonHint shows the button, the key, or the pointer fallback", async t => {
  t.after(() => setInputMode("controller"));
  const render = props => renderToStaticMarkup(React.createElement(ButtonHint, props));
  setInputMode("controller");
  assert.equal(render({ button: "LB", className: "dwb-bumper" }), '<span class="dwb-bumper" aria-label="LB button">LB</span>');
  setInputMode("keyboard");
  assert.equal(render({ button: "LT", className: "dwb-bumper", label: "Previous tab" }),
    '<span class="dwb-bumper is-key" aria-label="Previous tab">Shift F6</span>');
  setInputMode("pointer");
  assert.equal(render({ button: "LB" }), "");
  assert.equal(render({ button: "LB", pointer: React.createElement("i", null, "‹") }), "<i>‹</i>");
});

test("the input mode follows the last control used and is shared by every watched window", async t => {
  t.after(() => setInputMode("controller"));
  setInputMode("controller");
  const page = fakeWindow();
  const modal = fakeWindow();
  const stopPage = watchInputMode(page.view);
  const stopAgain = watchInputMode(page.view);
  const stopModal = watchInputMode(modal.view);
  assert.equal(page.attributes.get("data-dwb-input"), "controller");

  // The keyboard simulator reports its own source on Steam's button events.
  page.fire("vgp_onbuttondown", { detail: { button: 6, source: 2 } });
  assert.equal(getInputMode(), "keyboard");
  assert.equal(modal.attributes.get("data-dwb-input"), "keyboard", "stylesheets in every window follow");
  page.fire("vgp_onbuttondown", { detail: { button: 6, source: 1 } });
  assert.equal(getInputMode(), "controller");

  // Typing into a field, or holding a modifier, is not a change of controls.
  page.fire("keydown", { key: "a", target: { tagName: "INPUT" } });
  page.fire("keydown", { key: "Shift", target: { tagName: "DIV" } });
  assert.equal(getInputMode(), "controller");
  page.fire("keydown", { key: "F7", target: { tagName: "DIV" } });
  assert.equal(getInputMode(), "keyboard");

  // A brush of the trackpad doesn't hide the hints; real movement does.
  page.fire("mousemove", { movementX: 10, movementY: 5 });
  assert.equal(getInputMode(), "keyboard");
  page.fire("mousemove", { movementX: 30, movementY: 0 });
  assert.equal(getInputMode(), "pointer");
  assert.equal(page.attributes.get("data-dwb-input"), "pointer");
  page.fire("vgp_onbuttondown", { detail: { button: 1, source: 1 } });
  page.fire("pointerdown");
  assert.equal(getInputMode(), "pointer", "a click or tap switches at once");
  page.fire("vgp_onbuttondown", { detail: { button: 1 } });
  assert.equal(getInputMode(), "controller", "a button without a source is a controller");

  // Listeners stay until the last surface in a window lets go.
  stopPage();
  stopPage();
  assert.ok(page.listeners.size > 0);
  stopAgain();
  assert.equal(page.listeners.size, 0);
  assert.equal(page.attributes.has("data-dwb-input"), false);
  modal.fire("wheel");
  assert.equal(getInputMode(), "pointer");
  stopModal();
  assert.equal(modal.listeners.size, 0);
});

test("hints re-render when the input changes", async t => {
  t.after(() => setInputMode("controller"));
  setInputMode("controller");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => root.unmount()));
  let tree;
  function Probe() {
    tree = ButtonHint({ button: "RT", className: "dwb-bumper" });
    return null;
  }
  await act(async () => root.render(React.createElement(Probe)));
  assert.equal(tree.props.children, "RT");
  await act(async () => setInputMode("keyboard"));
  assert.equal(tree.props.children, "Shift F7");
  await act(async () => setInputMode("pointer"));
  assert.equal(tree.props.children, null);
});
