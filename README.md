# Wishlist Browser (Decky Loader Plugin)

[![Latest Release](https://img.shields.io/github/v/release/MatthewJohnstonDev/decky-wishlist-browser)](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/releases/latest)
[![CI and Release](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Browse your Steam wishlist, compare prices and find games to play on Steam Deck without leaving Gaming Mode. **No API key is required to get started.**

![Wishlist Browser main view](docs/screenshots/wishlist.webp)

## Installation

1. Download **decky-wishlist-browser.zip** from the [latest release assets](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/releases/latest) and save it to your Deck.
2. In Decky Loader, choose **Settings → Developer → Install Plugin from ZIP** and select the downloaded file.
3. Open **Quick Access → Decky → Wishlist Browser → Open Wishlist Browser**.

Steam can return your wishlist directly when **Game details** is public. For private profiles, the plugin tries the signed-in Steam client's wishlist cache. You can also select a public profile with **SteamID64 Override** in Quick Access settings.

**Upgrading from v1?** Open the browser once per account before clearing Steam browser storage to [import your collections and presets](docs/browser.md#collections-and-presets).

## What you can do

- **Wishlist** — track price drops, organise collections and save filters for later. Cards mark all-time lows in gold and near lows in mint.
- **New Deals** — see the price drops found since your last visit, with optional background alerts and expired deals you saw. Quick Access lists the best new ones.
- **Discover** — browse Steam's Trending and Popular charts. Connect IsThereAnyDeal for personalised recommendations and deal feeds.
- **Release Calendar** — see upcoming games by month and catch up on releases from the last 30 days.
- **Deals & Details** — watch trailers, read reviews and check Steam Deck compatibility, ProtonDB ratings and HowLongToBeat estimates.
- **Steam Family** — see which games you can already play through your family library.

## Controls

| Button | Keyboard | In the browser | In Deals & Details |
| --- | --- | --- | --- |
| A / B | Enter / Esc | Open game details / go back | Select / go back |
| Menu | F9 | Open game actions | Open game actions |
| LB / RB | F6 / F7 | Switch tabs: Wishlist, New Deals, Discover, Calendar | Previous / next game |
| LT / RT | Shift F6 / Shift F7 | Switch sections: collections, deal filters, feeds | Switch pricing tabs or media |
| L3 / R3 | Ctrl F6 / Ctrl F7 | Search / filter | |
| Y | F4 | Open Settings | Play or pause the trailer |

On-screen hints follow what you use: buttons for a controller, keys for a keyboard, and none for a mouse or touch, which also shows scrollbars.

See the [browser guide](docs/browser.md) for [recommendations](docs/browser.md#discover), [collections](docs/browser.md#collections-and-presets), [trailer controls](docs/browser.md#deals--details) and [deal ratings](docs/browser.md#price-history-and-best-buys).

## Optional setup

Press **Y** in the browser or open **Quick Access → Decky → Wishlist Browser → Settings**. Use **LB / RB** to reach **Services & data**.

- [IsThereAnyDeal prices](docs/setup.md#isthereanydeal-prices) — add a free API key by QR code, file or keyboard for store comparisons and price history.
- [Heroic libraries](docs/setup.md#connected-libraries-heroic) — check Epic, GOG and Amazon ownership using local game lists.
- [Backup and restore](docs/setup.md#backup-and-restore) — move saved collections and preferences between devices.

## More screenshots

| Deals & Details | Discover (For You) |
| :---: | :---: |
| ![Deals & Details overview with trailer, prices, HLTB, and Deck/ProtonDB badges](docs/screenshots/game-details.webp) | ![Discover tab with personalized For You recommendations](docs/screenshots/discover.webp) |
| **Release Calendar** | **Steam Reviews** |
| ![Release Calendar showing upcoming wishlist releases by month](docs/screenshots/calendar.webp) | ![Game Details Steam Reviews tab with filters and sorting](docs/screenshots/reviews.webp) |

## Contributing

This plugin is in early development. Please [report issues](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/issues) with details of your setup. See the [contributor guide](CONTRIBUTING.md) for development and testing instructions.
