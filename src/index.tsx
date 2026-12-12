import { startAlertChecks } from "./alertService";
import React from "react";
import { definePlugin, routerHook } from "@decky/api";
import { staticClasses } from "@decky/ui";
import { FaHeart } from "react-icons/fa";
import { QamPanel } from "./QamPanel";
import { WISHLIST_ROUTE } from "./types";
import { WishlistPage } from "./WishlistPage";

export default definePlugin(() => {
  const stopAlerts = startAlertChecks();
  routerHook.addRoute(WISHLIST_ROUTE, () => <WishlistPage />);

  return {
    name: "Wishlist Browser",
    titleView: <div className={staticClasses.Title}>Wishlist Browser</div>,
    content: <QamPanel />,
    icon: <FaHeart />,
    onDismount() {
      stopAlerts();
      routerHook.removeRoute(WISHLIST_ROUTE);
    },
  };
});
