# Wishlist Browser (Decky Loader Plugin)

Browse your Steam Wishlist in a native, controller-friendly Gaming Mode view with Steam Deck compatibility badges, review scores, **HowLongToBeat (HLTB)** completion times, and **IsThereAnyDeal (ITAD)** historical lows & multi-store price comparisons.

## Features
- **Quick Access Menu Launch**: Open your full-screen browser directly from **Quick Access Menu → Decky → Wishlist Browser → Open Wishlist Browser**, with configuration tucked under **Settings**.
- **Three Built-In Tabs**:
  - **Wishlist**: Filter, sort, and compare deals across your Steam Wishlist.
  - **Discovery Queue**: Multi-column Discovery grid (matching Wishlist cards, lowest-first Steam/ITAD pricing, and controller actions) using Steam's Gaming Mode session queue when available or automatic Wishlist-taste-matched Steam recommendations, plus an **Open Steam Queue Web** button.
  - **Release Calendar**: Chronological timeline of your **Recently Released (Last 30 Days)**, **Upcoming Month-by-Month**, and **Coming Soon / TBA** wishlist games, plus a one-click **Open Steam Personal Calendar** shortcut.
- **Controller-First Card Actions**: Press **A** on any game for **Deals & Details**, or press **X** directly on a card to jump straight to its **Steam Store** page.
- **Filter & Sort with a Controller**:
  - Filters: **On Sale**, **★ Historical Low**, **Deck Verified+**, **Under Max Price**, **Metacritic (`70+`–`90+`)**, **Steam Reviews (`70%+`–`95%+`)**, **HLTB Length** (`<10h`, `10–25h`, `25h+`), **Hide Coming Soon**, and on-screen keyboard **Search**.
  - Sorts: **Wishlist Priority**, **Biggest Discount**, **Price (Low → High)**, **Best vs Historical Low**, **Highest Rated**, **Highest Metacritic**, **Shortest to Beat (HLTB)**, **Recently Added**, and **Release Date**.
- **HowLongToBeat Integration**: Automatically fetches and caches Main Story, Main + Extras, and Completionist playtimes in SQLite.
- **IsThereAnyDeal Integration**: With an optional free ITAD API key, displays all-time historical lows, a **visual Price-Range Bar** (**All-Time Low → Now → Regular**), bundle counts, and live store-by-store offers in the Game Detail modal — with configurable **ITAD Storefronts** and **Key / DRM Platform** filtering (`Steam Keys Only`, `Steam & GOG / DRM-Free`, or `All`) inside the QAM **Settings** sub-menu.
- **Zero-Typing ITAD Key Setup**: Enter your ITAD API key via on-screen keyboard, scan a **QR code from your phone/PC** on the same Wi-Fi, or **import from a `.txt` file** on your Steam Deck.

## Installation
1. Download the plugin archive (`decky-wishlist-browser-v*.zip`) from the **[Releases](https://github.com/MatthewJohnstonDev/decky-wishlist-browser/releases)** page (under **Assets**, not "Source code (zip)").
2. Copy the ZIP to your SteamOS device (e.g. via Decky File Server into `/home/deck/Downloads`).
3. On your Steam Deck / SteamOS device: **Decky Menu → Settings → Developer → Install Plugin from ZIP**.

## Optional: Setting Up IsThereAnyDeal (Recommended)
1. Visit [isthereanydeal.com/dev/app/](https://isthereanydeal.com/dev/app/) and create a free app/API key.
2. Open **Quick Access Menu → Decky → Wishlist Browser → HLTB & IsThereAnyDeal**.
3. Choose one of three easy ways to add your key:
   - **Phone / PC (QR)**: Select **Setup ITAD Key from Phone / PC (QR)** and scan the QR code on the same Wi-Fi to paste the key from your phone or PC.
   - **`.txt` File Import**: Save the key into `/home/deck/Downloads/itad-key.txt` and select **Import ITAD Key from .txt File**.
   - **Paste / Type**: Enter the key in **IsThereAnyDeal API Key** and select **Save & Test ITAD Key**.

## Wishlist Privacy Note
Steam's public wishlist API works when your Steam Profile's **Game details** privacy setting is **Public**. If your profile is private, Wishlist Browser also attempts to read your signed-in client wishlist cache automatically, or you can specify a public **SteamID64 Override** in QAM settings.
