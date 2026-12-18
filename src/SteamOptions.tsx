import React, { useEffect, useState } from "react";
import { call } from "@decky/api";
import { DialogButton, Focusable } from "@decky/ui";
import { openWebUrl } from "./steamClient";
import type { WishlistGame } from "./types";

type Options = NonNullable<WishlistGame["steamOptions"]>;

const style = { whiteSpace: "normal", textAlign: "left", padding: "10px 16px", minWidth: 0 } as const;

/** Steam editions, packages and Complete the Set bundles sold for this app. */
export function SteamOptions({ game, country }: { game: WishlistGame; country: string }) {
  const [fetched, setFetched] = useState<Options>([]);
  useEffect(() => {
    setFetched([]);
    if (!game.appId || game.steamOptions?.length) return;
    let active = true;
    void call<[number, string, string], { steamOptions?: Options }>("get_game_profile", game.appId, country, "options")
      .then(res => { if (active && Array.isArray(res?.steamOptions)) setFetched(res.steamOptions); })
      .catch(() => {});
    return () => { active = false; };
  }, [game.appId, game.steamOptions?.length, country]);
  const options = game.steamOptions?.length ? game.steamOptions : fetched;
  if (!options.length) return null;
  return <Focusable flow-children="column" style={{ display: "grid", gap: 8, paddingBlock: 8 }}>
    <strong>Steam purchase options</strong>
    {options.map(o => <DialogButton key={String(o.bundle) + o.id} style={style}
      onClick={() => openWebUrl("https://store.steampowered.com/" + (o.bundle ? "bundle/" : "sub/") + o.id + "/")}>
      {o.name} · {o.bundle && !o.set ? "Complete the set · Check your price on Steam" :
        (o.bundle ? "Full set · " : "") + (o.price || "View on Steam")}
    </DialogButton>)}
  </Focusable>;
}
