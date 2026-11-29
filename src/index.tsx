import React from "react";
import { definePlugin, routerHook } from "@decky/api";
import { staticClasses } from "@decky/ui";
import { FaHeart } from "react-icons/fa";
import { QamPanel } from "./QamPanel";
import { WISHLIST_ROUTE } from "./types";
import { WishlistPage } from "./WishlistPage";

export default definePlugin(() => {
  routerHook.addRoute(WISHLIST_ROUTE, () => <WishlistPage />);

  return {
    name: "Wishlist Browser",
    titleView: (
      <div
        className={staticClasses.Title}
        style={{ display: "flex", alignItems: "center", gap: "8px" }}
      >
        <FaHeart color="#66c0f4" />
        <span>Wishlist Browser</span>
      </div>
    ),
    content: <QamPanel />,
    icon: <FaHeart />,
    onDismount() {
      routerHook.removeRoute(WISHLIST_ROUTE);
    },
  };
});
