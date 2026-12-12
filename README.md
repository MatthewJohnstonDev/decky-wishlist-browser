# Wishlist Browser (Decky Loader Plugin)

Browse your Steam Wishlist, discover new PC game deals, and track upcoming releases in a native, controller-friendly Gaming Mode view — complete with SteamOS-style **Steam Deck compatibility & controller badges**, **Steam Family** library awareness, review scores, **HowLongToBeat (HLTB)** completion times, and **IsThereAnyDeal (ITAD)** historical lows & multi-store price comparisons.

## Features
- **Quick Access Menu Launch**: Open the full-screen browser from **Quick Access Menu → Decky → Wishlist Browser → Open Wishlist Browser**. Opening the QAM also silently pre-warms your Wishlist and Steam Family library in the background so the page opens nearly instantly.
- **Three Built-In Tabs**:
  - **Wishlist**: Filter, sort, and compare deals across released games on your Steam Wishlist. Your active tab, filters, sort order, and scroll position persist when viewing store pages and pressing Back.
  - **Discover**: Browse trending PC deals powered by IsThereAnyDeal (**Hottest Deals**, **Most Popular**, **Most Wishlisted**) with automatic exclusion of games you already own, wishlist, or ignore on Steam. Hide unwanted titles with a reason (**Not Interested** or **Owned Elsewhere**, synced with Steam) or add finds straight to your Steam Wishlist — and inspect/restore locally hidden games anytime from **QAM → Settings → Maintenance → Ignored Apps**.
  - **Release Calendar**: Switch between **Upcoming** (month-by-month timeline + Coming Soon / TBA) and **Recently Released** (last 30 days) for your wishlisted games, plus a one-click **Open Steam Personal Calendar** shortcut.
- **Steam Family Library Awareness**:
  - Automatically detects games shared by your **Steam Family** group and displays **In Family** / **In Family (N)** badges on cards and detail views.
  - Filter your Wishlist by **All**, **Hide In Family**, or **Only In Family**, and toggle whether Steam Family games appear in **Discover**.
- **Customisable browser view** — choose **Display settings** or press **Y** to switch between Grid and List. Start with Compact, Standard (default), or Detailed, then toggle Steam reviews, playtime, Steam Family, historical low, release date, Metacritic and controller support. Apply saves your choices across tabs. Calendar dates and Deck compatibility stay visible. Grid uses the cards-per-row setting in Decky.
- **Controller shortcuts**
  - **A** opens Deals & Details. **Menu** opens Game actions, including Open Steam Store, Add to Wishlist and Ignore in Discover, or Remove from Wishlist with confirmation elsewhere.
  - **LB / RB** switch tabs. **LT / RT** move through loaded cards by roughly one screen.
  - **L3** opens Search and **R3** opens Filters on Wishlist and Discover.
- **Offer comparison** — prices, retailer names, discounts and savings use the same lowest-priced offer, with Steam preferred on ties.
- **Collections and presets**
  - On a released Wishlist game, press **Menu → Manage collections** to create a collection or toggle membership in several. Open **Collections** on the toolbar to browse a group, then narrow it with search and filters. Remove its active chip to return to the full wishlist.
  - Choose **Collections → Save current preset** on Wishlist or **Presets → Save current preset** on Discover. Presets remember search, filters, sort order and the selected collection or Discover family setting. They re-evaluate the current games each time you open them.
  - Use **Edit** to rename or delete a collection or preset, or to replace a preset with your current selection. Deleting a collection leaves the Steam wishlist untouched and removes the collection restriction from linked presets.
  - Collections and presets use local browser storage on this device, keyed by Steam account when available. Clearing browser storage removes them.
- **Smart presets** include **Bargain Bin** (on sale, up to 5 in your currency), **Perfect for Deck** (Verified, full controller support, 85%+ positive), **Weekend Games** (on sale, under 10 hours), **Must Buy** (historical low, 90%+ positive, requires ITAD), **Already Available** (Steam Family, Wishlist only), **Fresh Releases** (last 30 days), and **Hidden Gems** (90%+ positive from 1–999 reviews). Discover keeps the current deals feed and family setting.
- **Price alerts** — choose **Game actions → Price alert** on a card or in Details. Set one target per game for a maximum price (including free), minimum discount, or the recorded ITAD low. Choose Steam only or the best offer from the browser’s regional overview. The discount applies to that best offer. Historical lows require an ITAD key, even for Steam-only checks.
  - **Quick Access → Wishlist Browser → Price alerts** lists matches and last checked prices. Select a game to edit, pause, resume or remove its alert. Alerts stay on this device for your signed-in Steam account until you remove them, even if the game leaves your wishlist.
  - Only watched games are checked, on save, shortly after plugin startup and hourly while Decky is running. **Check now** uses the same cached prices as the browser (up to 30 minutes for Steam and one hour for ITAD). No checks run during sleep or while the Deck is powered off.
  - A Decky notification appears when the target is first met. Another notification requires a successful check outside the target followed by a new match. If the currency changes, reopen the alert from the game to set a new target.
- **Random** opens Deals & Details for one matching game from the filtered wishlist or the loaded Discover deals, including matches beyond the visible rows.
- **Deals & Details** opens a full-screen page. The header groups the title, publisher and release date alongside the current best offer and all-time low across stores. The regular Steam price is crossed out when it’s higher than the current offer. Use **LT / RT** or select a thumbnail in the gallery to browse filtered games without changing tabs. **B**, **Escape** or **Back** returns to the last game viewed in the browser. **LB / RB** switch tabs.
  - **Overview** shows trailers, screenshots, description, tags, features and playtimes. Deal ratings appear in **Price History** once offers and history have settled. **Steam Store** opens the full store page.
  - When the description sits beside the trailer, press **Left** from the description to reach the player. **Up / Down** stays in the current column. Use the arrows under the trailer to browse videos and screenshots. Select play, pause, sound or fullscreen with **A**. **B** exits fullscreen first. Changing games or tabs stops the trailer. Trailers autoplay with sound by default. Toggle autoplay and sound separately under **Game actions**. The player’s speaker button also saves your sound preference on this device. Media availability depends on the game, network and supported video codecs.
  - **Deck checks** expands Valve’s compatibility notes. The **ProtonDB** button shows the community tier for Linux overall and opens community reports for Deck performance and settings. These ratings are independent of Valve’s Deck verification.
  - Opening Overview requests Steam media and compatibility information, missing Steam tags and the public ProtonDB summary for that app ID. Results are cached in memory for up to one hour. Videos stream directly from Steam when played. Video playback uses dash.js, whose licence and notices are included in the ZIP.
  - **All Deals** lists available offers by price. Cycle the sort to compare discounts or expiry times. Select a store to open it or press **X** on a voucher offer to copy its code.
  - **Price History** — with an ITAD key, compare Steam and other stores for 3, 6 or 12 months or the full recorded history. Tap the chart or use **Earlier** and **Later** to inspect individual observations. The comparison below the chart shows the historical low, average sale, price range and savings over Steam.
  - Each dot is the lowest recorded price change for that UTC day and series. Gaps mean no recorded changes. Range statistics show the lowest price and its latest date, the average of daily discounted lows, the median discount on those lows and the median number of days between sale starts at the same shop. A dash means there is insufficient data.
  - The current offer shows savings against Steam, distance from the recorded low and a rating based on all available history in the same currency. **Outstanding** matches or beats the low, **Excellent** is within 5% and **Great** is within 15%. Beyond that, **Good** is below the average sale price, **Consider waiting** is at least 25% above the low, and **Fair** covers the remainder.
  - History loads when you open details and stays in memory for up to six hours. It covers Steam plus your selected shops, or all shops by default. Historical changes lack DRM information. Current third-party offers still follow your DRM preference.
- **Sale deadlines** — cards show the displayed offer's countdown when a deadline is known. The countdown updates every minute and highlights the last 24 hours. **Ending Soon** filters for those 24 hours or sorts known deadlines first. In Discover the sort applies to loaded Hottest Deals.
- **Best Buys** — this Wishlist sort gives up to 30 points for proximity to the historical low, 15 for the discount, 20 for wishlist priority, 20 for positive reviews weighted by review count, 10 for Deck compatibility and 5 for sales ending within 24 hours. Family availability subtracts 20 points. Missing prices sort last. Ranking uses the overview data and never fetches individual history logs.
- **Filter & Sort with a Controller**:
  - Filters: **On Sale**, **★ Historical Low** (matches or beats the recorded low), **Near Low** (above the low by up to 15%), **Deck Verified**, **Deck Playable**, **Full controller support**, **Steam Family**, **Price** (`≤ $5`–`≤ $50`), **Metacritic** (`70+`–`90+`), **Review count** (under 500 or 1,000, or at least 100, 1,000 or 10,000), **Steam Reviews** (`70%+`–`95%+`), **HLTB Length** (`<10h`, `10–25h`, `25h+`), **Release Date** (`Last 30d`, `90d`, `1y`, `Older`), and on-screen keyboard **Search** — with removable active-filter pills.
  - Select both Deck ratings or both low-price options to include either category. Review count filters exclude games with no recorded reviews.
  - Sorts: **Best Buys**, **Ending Soon**, **Biggest Discount**, **Biggest Savings (Amount Off)**, **Wishlist Priority**, **Price (Low → High)**, **Best vs Historical Low**, **Highest Rated**, **Highest Metacritic**, **Shortest to Beat (HLTB)**, **Release Date (Newest / Oldest)**, and **Recently Added**.
- **HowLongToBeat Integration**: Automatically fetches and caches Main Story, Main + Extras, and Completionist playtimes in SQLite.
- **IsThereAnyDeal Integration**: With an optional free ITAD API key, unlocks the **Discover** tab plus all-time historical lows, an **interactive price history chart**, bundle counts, and live store-by-store offers — with configurable **ITAD Storefronts** and **Key / DRM Platform** filtering (`Steam Keys Only`, `Steam & GOG / DRM-Free`, or `All`) inside QAM **Settings**.
- **Zero-Typing ITAD Key Setup**: Enter your ITAD API key via on-screen keyboard, scan a **QR code from your phone/PC** on the same Wi-Fi (backed by a temporary auto-expiring LAN setup server), or **import from a `.txt` file** on your Steam Deck.
- **Performance**:
  - **Persistent HTTP/HTTPS Keep-Alive Pooling** with transparent `gzip`/`deflate` decompression and automatic stale-socket retry.
  - **Background lookups** prioritise the active tab and can prefetch one more row while the browser is idle. Steam, ITAD, HLTB and Metacritic each have concurrency limits. Wishlist and detail lookups skip ITAD requests when no key is configured.
  - **Filters and sorting** check the rest of the loaded list when they need missing playtimes or Metacritic scores. Turn off Auto-Fetch HLTB Times to limit automatic playtime checks to cached data.
  - **Game details** show cached data immediately. Prices, playtimes and ratings update independently and share pending lookups with the cards.
  - **Indexed SQLite and bounded memory caches** warm up on startup. Startup maintenance runs at most once a day and keeps ignored-game labels and recent expired HLTB results for offline use.
  - **Memoized game cards** reuse unchanged data as other games receive updates.

## Installation
1. Download the plugin archive (`decky-wishlist-browser.zip`) from the **[Releases](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/releases)** page (under **Assets**, not "Source code (zip)").
2. Copy the ZIP to your SteamOS device (e.g. via Decky File Server into `/home/deck/Downloads`).
3. On your Steam Deck / SteamOS device: **Decky Menu → Settings → Developer → Install Plugin from ZIP**.

## Optional: Setting Up IsThereAnyDeal (Recommended)
1. Visit [isthereanydeal.com/dev/app/](https://isthereanydeal.com/dev/app/) and create a free app/API key.
2. Open **Quick Access Menu → Decky → Wishlist Browser → Settings → HLTB & IsThereAnyDeal**.
3. Choose one of three easy ways to add your key:
   - **Phone / PC (QR)**: Select **Setup ITAD Key from Phone / PC (QR)** and scan the QR code on the same Wi-Fi to paste the key from your phone or PC.
   - **`.txt` File Import**: Save the key into `/home/deck/Downloads/itad-key.txt` and select **Import ITAD Key from .txt File**.
   - **Paste / Type**: Enter the key in **IsThereAnyDeal API Key** and select **Save & Test ITAD Key**.

## Wishlist Privacy Note
Steam's public wishlist API works when your Steam Profile's **Game details** privacy setting is **Public**. If your profile is private, Wishlist Browser also attempts to read your signed-in client wishlist cache automatically, or you can specify a public **SteamID64 Override** in QAM settings.
