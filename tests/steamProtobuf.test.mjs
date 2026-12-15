import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeSteamIgnoreListProtobuf,
  decodeSteamInterestStateProtobuf,
  encodeSteamAppIdProtobuf,
} from "../src/steamProtobuf.ts";

test("encodeSteamAppIdProtobuf and decodeSteamInterestStateProtobuf handle Steam wire format", () => {
  // 1145360 -> tag 0x08 + varint [0x90, 0xf4, 0x45]
  assert.deepEqual(Array.from(encodeSteamAppIdProtobuf(1145360)), [0x08, 0x90, 0xf4, 0x45]);
  assert.deepEqual(Array.from(encodeSteamAppIdProtobuf(10)), [0x08, 0x0a]);

  // field 1 (owned=0), field 2 (wishlist=1), field 3 (ignored=1), field 10 (length-delimited skip), field 9 (temporarily_owned=1)
  const payload = new Uint8Array([
    0x08, 0x00, // field 1: owned = false
    0x10, 0x01, // field 2: wishlist = true
    0x18, 0x01, // field 3: ignored = true
    0x52, 0x03, 0xaa, 0xbb, 0xcc, // field 10: length-delimited (3 bytes)
    0x48, 0x01, // field 9: temporarily_owned = true
  ]);
  assert.deepEqual(decodeSteamInterestStateProtobuf(payload), {
    owned: false,
    wishlist: true,
    ignored: true,
    temporarilyOwned: true,
  });

  assert.deepEqual(decodeSteamInterestStateProtobuf(new Uint8Array(0)), {
    owned: false,
    wishlist: false,
    ignored: false,
    temporarilyOwned: false,
  });

  // CStorePreferences_GetIgnoreList_Response:
  // entry 1: appid=1145360 (0x08 0x90 0xf4 0x45), reason=0 (0x18 0x00) -> 6 bytes
  // entry 2: packageid=999 (0x10 0xe7 0x07), reason=2 (0x18 0x02) -> ignored (no appid)
  // entry 3: appid=413150 (0x08 0xde 0x9b 0x19), reason=2 (0x18 0x02) -> 6 bytes
  const ignoreListPayload = new Uint8Array([
    0x0a, 0x06, 0x08, 0x90, 0xf4, 0x45, 0x18, 0x00,
    0x0a, 0x05, 0x10, 0xe7, 0x07, 0x18, 0x02,
    0x0a, 0x06, 0x08, 0xde, 0x9b, 0x19, 0x18, 0x02,
  ]);
  assert.deepEqual(decodeSteamIgnoreListProtobuf(ignoreListPayload), [1145360, 413150]);
  assert.deepEqual(decodeSteamIgnoreListProtobuf(new Uint8Array(0)), []);
});
