import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./harness.mjs";

test("an unmocked application import identifies the missing module and its importer", () => {
  assert.throws(() => load("steamFamily.ts", {}), /Unmocked import "\.\/steamTransport" in steamFamily\.ts/);
});

test("compiled modules use the current test's dependencies on every load", () => {
  const imports = [];
  for (const label of ["first", "second"]) {
    const { DetailCache } = load("detailCache.ts", {
      get react() {
        imports.push(label);
        return {};
      },
    });
    assert.equal(typeof DetailCache, "function");
  }
  assert.deepEqual(imports, ["first", "second"]);
});
