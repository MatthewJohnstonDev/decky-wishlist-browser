# Wishlist Browser (Decky Loader Plugin)

[![Latest Release](https://img.shields.io/github/v/release/MatthewJohnstonDev/decky-wishlist-browser)](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/releases/latest)
[![CI and Release](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Browse your Steam Wishlist, discover new PC game deals, and track upcoming releases in a native, controller-friendly Gaming Mode view — complete with SteamOS-style **Steam Deck compatibility & controller badges**, **Steam Family** library awareness, review scores, **HowLongToBeat (HLTB)** completion times, and **IsThereAnyDeal (ITAD)** historical lows & multi-store price comparisons.

> [!NOTE]
> **Early development:** This plugin started out as a personal project for my own setup, so expect some rough edges and a bit of jank in places. It has not yet been tested across a wide variety of SteamOS devices, screen resolutions, or Linux gaming distros (such as Bazzite). If you hit layout quirks or bugs on your setup, feel free to open an [issue](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/issues).

## Screenshots

![Wishlist Browser main view](docs/screenshots/wishlist.webp)

| Deals & Details | Discover (For You) |
| :---: | :---: |
| ![Deals & Details overview with trailer, prices, HLTB, and Deck/ProtonDB badges](docs/screenshots/game-details.webp) | ![Discover tab with personalized For You recommendations](docs/screenshots/discover.webp) |
| **Release Calendar** | **Steam Reviews** |
| ![Release Calendar showing upcoming wishlist releases by month](docs/screenshots/calendar.webp) | ![Game Details Steam Reviews tab with filters and sorting](docs/screenshots/reviews.webp) |

## Features
- **Quick Access Menu Launch**: Open the full-screen browser from **Quick Access Menu → Decky → Wishlist Browser → Open Wishlist Browser**. Opening the QAM also silently pre-warms your Wishlist and Steam Family library in the background so the page opens nearly instantly.
- **Three Built-In Tabs**:
  - **Wishlist**: Filter, sort, and compare deals across released games on your Steam Wishlist. Your active tab, filters, sort order, and scroll position persist when viewing store pages and pressing Back. Switch to **New Deals** under Wishlist to browse active wishlist price drops across **Unseen**, **Last 24 hours**, **Last 7 days**, and **Last 30 days** tabs (**LB / RB** switch ranges while focused inside New Deals). Opening **Unseen** automatically counts everything as seen while keeping that visit’s unseen deals visible, and expired or ended deals are automatically removed. Configure what appears in **New Deals** (**Any price drop**, **Near low**, or **All-time low**) and **Notify on open** (**Off**, **Any price drop**, **Near low**, or **All-time low**) independently under **Settings → Functionality**.
  - **Discover** starts on **For You** with an ITAD key or **Trending** without one. LT / RT switch between seven feeds. Game feeds remember their position and sort for the session. Neighbouring feeds load in the background after a short pause. Sort the loaded games by default feed order, price in either direction, discount, Steam reviews, release date, Metacritic or HowLongToBeat.
  - **Trending** shows games climbing Steam’s weekly most-played chart, ordered by places gained. **Popular** shows Steam’s concurrent-player ranking. Both use global charts with regional Steam prices, include full-price games and work without an ITAD key. Price history filters are paused on these two feeds. Older Most Popular presets now open Steam Popular.
  - **For You** compares up to 200 deals per page with your wishlist, played games and feedback using ranked Steam tags. Each match needs at least two specific shared traits from the same game. Higher wishlist priorities get a small boost. The card shows the shared tags and the game behind the suggestion. Open Game actions to read the full reason. Price and discount do not improve relevance.
  - **Discover → Presets → Library playtime** is on by default. For You uses up to 40 games with an hour of lifetime play or 30 minutes in the last two weeks. Recent play gets a boost and lifetime weighting caps at 100 hours. Only game IDs and country go to the plugin for Steam tag lookups. Minutes stay in the Steam client.
  - **Discover → Game actions → Tune For You** lets you choose **More like this** or **Less like this** on tagged games. The last 100 ratings are saved locally per account. Rated titles leave For You. Similar games move up or down. Use **Discover → Presets → Review For You feedback** to undo ratings or reset them all.
  - **Game actions → Find similar games** focuses Discover on a single game. Choose **Back to For You** to return to the full profile. Existing Discover filters apply. Load more deals to widen the search. If there are no close matches, the list stays empty.
  - **Game actions → Hide from For You** hides a title and its recognised editions for your account without changing Steam’s ignore list. Use **Discover → Presets → Restore hidden recommendations** to clear the list.
  - All Discover feeds check local library and wishlist names for common edition suffixes and group duplicate listings. This works when Steam supplies the title. Renamed rereleases can still slip through, and unrelated games with identical names can be grouped.
  - **Hottest Deals** and **Most Wishlisted** use IsThereAnyDeal. **Ending Soon** shows loaded Hottest Deals with known future expiries, earliest first. All feeds come with automatic exclusion of games you already own, wishlist, or ignore on Steam. Hide unwanted titles with a reason (**Not Interested** or **Owned Elsewhere**, synced with Steam) or add finds straight to your Steam Wishlist — and inspect/restore locally hidden games anytime from **QAM → Settings → Maintenance → Ignored Apps**.
  - **Bundles** lists active ITAD bundles, tier contents, expiry dates, wishlisted games, Steam ownership and Deck Verified counts. Sort loaded results or narrow by wishlist matches, Steam listings or ownership. A Steam listing does not guarantee a Steam key. Check activation and pick limits at the retailer. Potential savings compare eligible titles in a single tier against current same-currency wishlist deals. Add-ons and known choice bundles are excluded from savings estimates.
  - **Release Calendar**: Switch between **Upcoming** (month-by-month timeline + Coming Soon / TBA) and **Recently Released** (last 30 days) for your wishlisted games, plus a one-click **Open Steam Personal Calendar** shortcut.
- **Steam Family Library Awareness**:
  - Automatically detects games shared by your **Steam Family** group and displays **In Family** / **In Family (N)** badges on cards and detail views.
  - Filter your Wishlist by **All**, **Hide In Family**, or **Only In Family**, and toggle whether Steam Family games appear in **Discover**.
- **Customisable browser view** — choose **Settings** or press **Y** to open the structured **Display** and **Functionality** tabs (**LB / RB** switch tabs). Under **Display**, switch between Grid and List, pick cards per row, apply **Compact**, **Standard** (default), or **Detailed** presets, toggle individual card badges (Steam reviews, playtime, Steam Family, historical low, release date, Metacritic, controller support), and choose your HowLongToBeat playtime style. Under **Functionality**, configure default wishlist sort, independent **New Deals** visibility and **Notify on open** thresholds, automatic HLTB fetching, DRM platform filtering, and store country. Apply saves your choices across tabs. Calendar dates and Deck compatibility stay visible.
- **Controller shortcuts**
  - **A** opens Deals & Details. **Menu** opens Game actions, including Open Steam Store, Add to Wishlist and Ignore in Discover, or Remove from Wishlist with confirmation elsewhere.
  - **LB / RB** switch tabs. **LT / RT** switch Discover feeds, Calendar tabs or Wishlist sections (**All**, **New Deals**, and your collections).
  - **L3** opens Search. Select **Search Steam Store** to search beyond your wishlist and Discover results. Other tabs open Store search directly. Browse suggestions, revisit recent queries, include DLC or hide upcoming releases. Open a result for Deals & Details or add it directly to Steam. Search terms go to Steam. The last five submitted queries stay in local browser storage for your Steam account.
  - **R3** opens game filters. Under **Genres, tags & features**, select a tag once to include it, again to exclude it, and again to clear. Match any or all included tags. Genre choices use Steam’s top tags. Player features use Steam categories and require all selected features. You can also set a price range, minimum discount, demo and free-to-play filters, hide Early Access or DLC, and include upcoming games in Wishlist presets.
- **Offer comparison** — prices, retailer names, discounts and savings use the same lowest-priced offer, with Steam preferred on ties.
- **Collections and presets**
  - On a released Wishlist game, press **Menu → Manage collections** to create a collection or toggle membership in several. Open **Collections** on the toolbar to browse a group, then narrow it with search and filters. Remove its active chip to return to the full wishlist.
  - Choose **Collections → Save current preset** on Wishlist or **Presets → Save current preset** on Discover. Presets remember search, filters, sort order and the selected collection or Discover feed and family setting. They re-evaluate the current games each time you open them.
  - Use **Edit** to rename or delete a collection or preset, or to replace a preset with your current selection. Deleting a collection leaves the Steam wishlist untouched and removes the collection restriction from linked presets.
  - Collections, presets and change history are saved separately for each signed-in Steam account in `user-data.sqlite3` under Decky’s plugin settings directory. Clearing browser data, clearing the price cache or resetting plugin settings preserves saved data after import. These records stay on this device.
  - **Upgrading** — open the browser once for each account to import old collections and presets before clearing Steam browser storage. Old price targets are left untouched for rollback. V2 no longer checks them or sends price alerts. No rules transfer to ITAD automatically.
- **Smart presets** include **Bargain Bin** (on sale, up to 5 in your currency), **Perfect for Deck** (Verified, full controller support, 85%+ positive), **Weekend Games** (on sale, under 10 hours), **Must Buy** (historical low, 90%+ positive, requires ITAD), **Already Available** (Steam Family, Wishlist only), **Fresh Releases** (last 30 days), and **Hidden Gems** (90%+ positive from 1–999 reviews). Discover keeps the current deals feed and family setting.
- **Random** opens Deals & Details for one matching game from the filtered wishlist or the loaded Discover games, including matches beyond the visible rows.
- **Deals & Details** opens a full-screen page. The header shows the game gallery, all-time low, discount and best current offer in one row. The discount compares that offer with the regular Steam price, shown crossed out when space allows. The Steam Store and best third-party offer each show their own price. A green check marks the cheaper store (including when Steam is discounted and tied for or holding the lowest current price). Gold marks an all-time low and mint marks a price within 15% of the low. Use **LT / RT** or select a Steam capsule in the header to change games. The title appears above **About this game**. The header also contains **Steam Store** and a link to the best third-party offer when available. Press **Menu** for Game actions. The **B** shortcut in the bottom bar shows the tab and feed or collection you came from. Press **B** or **Escape** to return to the last game viewed there. Use the D-pad and **A** (or **LB / RB** while focused on the tabs or tab panel) to switch between All Deals, Price History, Bundles, Steam Reviews and Metacritic below the overview.
  - **Game artwork** fades into a muted backdrop while the gallery and cards keep a consistent Steam blue. Game titles always use text. Separate badges show Steam positivity and review counts alongside the Metacritic score when available. Text, gallery and backdrop transitions respect reduced motion.
  - **Overview** pairs the trailer and screenshots with an equally tall description card containing reviews, compatibility and playtimes. Descriptions fill the available lines before **Read more** appears; when spare vertical space remains below a short description, a subtle rotating spotlight fades between Steam and Metacritic review quotes. Publisher, release date, genres, tags and Steam features appear below both cards. Choose **Show all** for longer lists. Deal ratings appear in **Price History** once offers and history have settled. **Steam Store** opens the full store page.
  - When the description sits beside the trailer, press **Left** from the description to reach the player. **Up / Down** stays in the current column. Press **LB / RB** to switch media or move left or right through the thumbnails to preview screenshots and trailers on focus. Press **Y** to play or pause the selected trailer, including in fullscreen. Select play, pause, sound or fullscreen with **A**. **B** exits fullscreen first. Changing games stops the trailer. Switching pricing tabs preserves the playback position. Trailers autoplay with sound by default. Toggle autoplay and sound separately under **Game actions**. The player’s speaker button also saves your sound preference on this device. Media availability depends on the game, network and supported video codecs.
  - Select the Deck status button to expand Valve’s compatibility notes. The button with the **ProtonDB** icon shows the community tier for Linux overall and opens community reports for Deck performance and settings. These ratings are independent of Valve’s Deck verification.
  - Opening Overview requests Steam media and compatibility information, missing Steam tags and the public ProtonDB summary for that app ID. Results are cached in memory for up to one hour. Videos stream directly from Steam when played. Scrolling past half the trailer pauses playback. It resumes at the same point when you scroll back, unless you paused it yourself or it finished. Video playback uses dash.js, whose licence and notices are included in the ZIP.
  - **All Deals** lists available offers by price. Cycle the sort to compare discounts or expiry times. Select a store to open it or press **X** on a voucher offer to copy its code.
  - **Bundles** shows Steam purchase options and any active ITAD bundles for this title. Open Complete the Set bundles in Steam for your ownership-adjusted price. Regular Steam offers and bundle prices stay separate.
  - **Steam Reviews** lets you scroll through English Steam user reviews right inside Deals & Details with **Helpful**, **All-time**, and **Recent** sorting, **All / Positive / Negative** filters, a **Steam Deck** toggle for reviews written primarily on Steam Deck, expandable long reviews, and **Load more reviews** pagination.
  - **Metacritic** displays PC **Critics** (Metascore) and **Users** (User Score) breakdowns and review cards with **All / Positive / Mixed / Negative** filtering, click-to-reveal user spoilers, direct links to full critic articles, and a shortcut to open the full Metacritic page.
  - **Price History** — with an ITAD key, compare Steam and other stores for 3, 6 or 12 months or the full recorded history. Tap the chart or use **Earlier** and **Later** to inspect individual observations. The comparison below the chart shows the historical low, average sale, price range and savings over Steam.
  - Each dot is the lowest recorded price change for that UTC day and series. Gaps mean no recorded changes. Range statistics show the lowest price and its latest date, the average of daily discounted lows, the median discount on those lows and the median number of days between sale starts at the same shop. A dash means there is insufficient data.
  - The current offer shows savings against Steam, distance from the recorded low and a rating based on all available history in the same currency. **Outstanding** matches or beats the low, **Excellent** is within 5% and **Great** is within 15%. Beyond that, **Good** is below the average sale price, **Consider waiting** is at least 25% above the low, and **Fair** covers the remainder.
  - History loads when you open details and stays in memory for up to six hours. It covers Steam plus your selected shops, or all shops by default. Historical changes lack DRM information. Current third-party offers still follow your DRM preference.
- **Sale deadlines** — cards show the displayed offer's countdown when a deadline is known. The countdown updates every minute and highlights the last 24 hours. **Ending Soon** filters for those 24 hours or sorts known deadlines first. In Discover the Ending Soon feed uses loaded Hottest Deals with a future deadline.
- **Best Buys** — this Wishlist sort gives up to 30 points for proximity to the historical low, 15 for the discount, 20 for wishlist priority, 20 for positive reviews weighted by review count, 10 for Deck compatibility and 5 for sales ending within 24 hours. Family availability subtracts 20 points. Missing prices sort last. Ranking uses the overview data and never fetches individual history logs.
- **Filter & Sort with a Controller**:
  - Filters: **On Sale**, **★ Historical Low** (matches or beats the recorded low), **Near Low** (above the low by up to 15%), **Deck Verified**, **Deck Playable**, **Full controller support**, **Steam Family**, **Price** (`≤ $5`–`≤ $50`), **Metacritic** (`70+`–`90+`), **Review count** (under 500 or 1,000, or at least 100, 1,000 or 10,000), **Steam Reviews** (`70%+`–`95%+`), **HLTB Length** (`<10h`, `10–25h`, `25h+`), **Release Date** (`Last 30d`, `90d`, `1y`, `Older`), and on-screen keyboard **Search** — with removable active-filter pills.
  - Select both Deck ratings or both low-price options to include either category. Review count filters exclude games with no recorded reviews.
  - Sorts: **Best Buys**, **Ending Soon**, **Biggest Discount**, **Biggest Savings (Amount Off)**, **Wishlist Priority**, **Price (Low → High)**, **Best vs Historical Low**, **Highest Rated**, **Highest Metacritic**, **Shortest to Beat (HLTB)**, **Release Date (Newest / Oldest)**, and **Recently Added**.
- **HowLongToBeat Integration**: Automatically fetches and caches Main Story, Main + Extras, and Completionist playtimes in SQLite.
- **IsThereAnyDeal Integration**: With an optional free ITAD API key, unlocks the four deal feeds and Bundles in **Discover** plus all-time historical lows, an **interactive price history chart**, bundle counts, and live store-by-store offers. Choose **ITAD Storefronts** in the Quick Access Menu and **DRM platform** under **Y → Settings → Browsing**.
- **Zero-Typing ITAD Key Setup**: Enter your ITAD API key via on-screen keyboard, scan a **QR code from your phone/PC** on the same Wi-Fi (backed by a temporary auto-expiring LAN setup server), or **import from a `.txt` file** on your Steam Deck.
- **Performance**:
  - **Persistent HTTP/HTTPS Keep-Alive Pooling** with transparent `gzip`/`deflate` decompression and automatic stale-socket retry.
  - **Background lookups** prioritise the active tab and can prefetch metadata and cover images for the next row while the browser is idle. Quick Access and the browser share in-flight Steam Family lookups. Steam, ITAD, HLTB and Metacritic each have concurrency limits. Wishlist and detail lookups skip ITAD requests when no key is configured.
  - **Filters and sorting** check the rest of the loaded list when they need missing playtimes or Metacritic scores. Turn off Auto-Fetch HLTB Times to limit automatic playtime checks to cached data.
  - **Game details** show cached data immediately. Prices, playtimes and ratings update independently and share pending lookups with the cards.
  - **Indexed SQLite and bounded memory caches** warm up on startup. Startup maintenance runs at most once a day and keeps ignored-game labels and recent expired HLTB results for offline use.
  - **Memoized game cards** reuse unchanged data as other games receive updates.

## Connected Libraries (Heroic)

1. Sign in to Epic, GOG or Amazon in Heroic Games Launcher and refresh the library there.
2. Open **Wishlist Browser → Settings → Connected Libraries** in the Decky quick access menu. Enable **Read Heroic libraries** for the current Steam account.
3. Check the title count and cache date for each store. **Rescan libraries** reads the local files again. Opening or refreshing the browser also reads them.

Cards show store icons and Game Details lists the matching platforms alongside Steam Family availability. Use **Filters → Owned elsewhere** in Wishlist or Discover to hide matches or show only matches. **Hide owned games in For You** also applies to similar games. Selecting **Owned only** overrides this preference. The recommendation preference starts off.

Matches use normalised titles. A recognised edition suffix can produce a separate **Other edition** label, which never hides a game. This is a hint, not proof of a licence. Identically named games, renamed releases and regional titles can match incorrectly.

The integration reads only Heroic’s local Epic, GOG and Amazon game lists (including uninstalled titles) from the native or Flatpak configuration. It does not log in to these services, read credentials or upload your Heroic library. Heroic’s local caches can be stale or belong to a different launcher user. Enabling the integration on a different Steam account replaces the previous link. Turn it off to stop reading the files.

## Installation
1. Download the plugin archive (`decky-wishlist-browser.zip`) from the **[Releases](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/releases)** page (under **Assets**, not "Source code (zip)").
2. Copy the ZIP to your SteamOS device (e.g. via Decky File Server into `/home/deck/Downloads`).
3. On your Steam Deck / SteamOS device: **Decky Menu → Settings → Developer → Install Plugin from ZIP**.

## Optional: Setting Up IsThereAnyDeal (Recommended)
1. Visit [isthereanydeal.com/dev/app/](https://isthereanydeal.com/dev/app/) and create a free app/API key.
2. Open **Quick Access Menu → Decky → Wishlist Browser → Settings → IsThereAnyDeal**.
3. Choose one of three easy ways to add your key:
   - **Phone / PC (QR)**: Select **Setup ITAD Key from Phone / PC (QR)** and scan the QR code on the same Wi-Fi to paste the key from your phone or PC.
   - **`.txt` File Import**: Save the key into `/home/deck/Downloads/itad-key.txt` and select **Import ITAD Key from .txt File**.
   - **Paste / Type**: Enter the key in **IsThereAnyDeal API Key** and select **Save & Test ITAD Key**.

## Optional ITAD Waitlist connection

An API key for price data and OAuth access to a personal Waitlist are separate. To authorise the latter, use **Quick Access → Wishlist Browser → Settings → Connect ITAD Waitlist**.

1. Open [ITAD apps](https://isthereanydeal.com/dev/app/) and configure the OAuth redirect URL as `http://127.0.0.1:34827/callback`.
2. Enter the OAuth client ID and client secret if required, then select **Authorize Waitlist access**. Complete the prompt on this Deck within five minutes. The callback listens on this device only. The link uses the [ITAD API](https://docs.isthereanydeal.com/) with Waitlist read and write permissions.
3. Open **Wishlist → ITAD Waitlist** to review Steam, ITAD, both lists or differences. Select a game or review the matching batch, deselect unwanted titles and confirm. Only unique Steam app matches are offered for import. **Game actions → ITAD Waitlist** handles individual additions and removals. Discover also offers **Add to both**.
4. Optionally enable copying new Steam additions made through Wishlist Browser to ITAD. Removals never propagate automatically. Manage notification rules at ITAD. Disconnect in Settings to remove local OAuth credentials for this Steam account.

## Backup and restore

**Quick Access → Wishlist Browser → Settings → Backup & restore** saves JSON files to `~/Downloads/Wishlist Browser/`. Copy a file to the same folder on another device, sign in to the same Steam account, refresh the file list and select a backup to preview it. Weekly backups run on browser open when enabled. The newest five automatic backups are kept separately from manual files.

**Merge** combines collection memberships, presets, hidden recommendations and feedback while keeping local preferences. **Replace** also restores card layout, browsing, region and shop preferences. Reopen the browser after restoring. Backups exclude API keys, OAuth credentials, account links, price caches, change history and old alert rules. Restoring never edits either online list.

## Wishlist Privacy Note
Steam's public wishlist API works when your Steam Profile's **Game details** privacy setting is **Public**. If your profile is private, Wishlist Browser also attempts to read your signed-in client wishlist cache automatically, or you can specify a public **SteamID64 Override** in QAM settings.

## Development

```bash
npm ci --legacy-peer-deps
npm run typecheck
npm run test:frontend
python3 -m unittest discover -s tests -v
npm run build
npm run package
```

Contributions, bug reports, and feature requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
