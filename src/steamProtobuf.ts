export interface SteamUserInterestState {
  owned: boolean;
  wishlist: boolean;
  ignored: boolean;
  temporarilyOwned: boolean;
}

/**
 * Encode a Protobuf message containing a single `optional uint32 appid = 1;` field.
 * Matches CWishlist_AddToWishlist_Request and CStore_GetUserGameInterestState_Request.
 */
export function encodeSteamAppIdProtobuf(appId: number): Uint8Array {
  const safeId = Math.max(0, Math.floor(appId)) >>> 0;
  const bytes: number[] = [0x08]; // field 1, wire type 0 (varint)
  let value = safeId;
  while (value >= 0x80) {
    bytes.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  bytes.push(value);
  return new Uint8Array(bytes);
}

/**
 * Decode owned/wishlist/ignored booleans from a serialized
 * CStore_GetUserGameInterestState_Response protobuf payload.
 */
export function decodeSteamInterestStateProtobuf(bytes: Uint8Array): SteamUserInterestState {
  const result: SteamUserInterestState = {
    owned: false,
    wishlist: false,
    ignored: false,
    temporarilyOwned: false,
  };
  if (!bytes || bytes.length === 0) {
    return result;
  }

  let offset = 0;
  const readVarint = (): { value: number; ok: boolean } => {
    let value = 0;
    let shift = 0;
    while (offset < bytes.length) {
      const b = bytes[offset++];
      if (shift < 35) {
        value += (b & 0x7f) * Math.pow(2, shift);
      }
      if ((b & 0x80) === 0) {
        return { value, ok: true };
      }
      shift += 7;
      if (shift > 70) {
        return { value: 0, ok: false };
      }
    }
    return { value: 0, ok: false };
  };

  while (offset < bytes.length) {
    const tag = readVarint();
    if (!tag.ok || tag.value <= 0) break;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;

    if (wireType === 0) {
      const val = readVarint();
      if (!val.ok) break;
      if (fieldNumber === 1) result.owned = val.value !== 0;
      else if (fieldNumber === 2) result.wishlist = val.value !== 0;
      else if (fieldNumber === 3) result.ignored = val.value !== 0;
      else if (fieldNumber === 9) result.temporarilyOwned = val.value !== 0;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 2) {
      const len = readVarint();
      if (!len.ok) break;
      offset += len.value;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      break;
    }
  }

  return result;
}

/**
 * Decode ignored Steam AppIDs from a serialized
 * CStorePreferences_GetIgnoreList_Response protobuf payload:
 *   repeated IgnoreListEntry ignore_list = 1;
 *   message IgnoreListEntry { optional uint32 appid = 1; optional uint32 packageid = 2; optional int32 reason = 3; }
 */
export function decodeSteamIgnoreListProtobuf(bytes: Uint8Array): number[] {
  const out = new Set<number>();
  if (!bytes || bytes.length === 0) {
    return [];
  }

  const readVarintAt = (
    buf: Uint8Array,
    start: number,
    end: number
  ): { value: number; next: number; ok: boolean } => {
    let offset = start;
    let value = 0;
    let shift = 0;
    while (offset < end) {
      const b = buf[offset++];
      if (shift < 35) {
        value += (b & 0x7f) * Math.pow(2, shift);
      }
      if ((b & 0x80) === 0) {
        return { value, next: offset, ok: true };
      }
      shift += 7;
      if (shift > 70) {
        return { value: 0, next: offset, ok: false };
      }
    }
    return { value: 0, next: offset, ok: false };
  };

  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarintAt(bytes, offset, bytes.length);
    if (!tag.ok || tag.value <= 0) break;
    offset = tag.next;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;

    if (wireType === 2) {
      const len = readVarintAt(bytes, offset, bytes.length);
      if (!len.ok) break;
      offset = len.next;
      const entryEnd = Math.min(bytes.length, offset + len.value);
      if (fieldNumber === 1) {
        let pos = offset;
        while (pos < entryEnd) {
          const innerTag = readVarintAt(bytes, pos, entryEnd);
          if (!innerTag.ok || innerTag.value <= 0) break;
          pos = innerTag.next;
          const innerField = Math.floor(innerTag.value / 8);
          const innerWire = innerTag.value & 7;
          if (innerWire === 0) {
            const val = readVarintAt(bytes, pos, entryEnd);
            if (!val.ok) break;
            pos = val.next;
            if (innerField === 1 && Number.isInteger(val.value) && val.value > 0 && val.value < 2147483648) {
              out.add(val.value);
            }
          } else if (innerWire === 1) {
            pos += 8;
          } else if (innerWire === 2) {
            const innerLen = readVarintAt(bytes, pos, entryEnd);
            if (!innerLen.ok) break;
            pos = innerLen.next + innerLen.value;
          } else if (innerWire === 5) {
            pos += 4;
          } else {
            break;
          }
        }
      }
      offset = entryEnd;
    } else if (wireType === 0) {
      const val = readVarintAt(bytes, offset, bytes.length);
      if (!val.ok) break;
      offset = val.next;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      break;
    }
  }

  return Array.from(out);
}
