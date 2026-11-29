# Wishlist Browser (Decky Loader Plugin)

Browse your Steam Wishlist in a native, controller-friendly Gaming Mode view with Steam Deck compatibility badges, review scores, **HowLongToBeat (HLTB)** completion times, and **IsThereAnyDeal (ITAD)** historical lows & multi-store price comparisons.

## Features
- **Quick Access Menu Launch**: Open your full-screen wishlist directly from **Quick Access Menu → Decky → Wishlist Browser → Open Wishlist Browser**.
- **Filter & Sort with a Controller**:
  - Filters: **On Sale**, **★ Historical Low**, **Deck Verified+**, **Under Max Price**, **Metacritic (`70+`–`90+`)**, **Steam Reviews (`70%+`–`95%+`)**, **HLTB Length** (`<10h`, `10–25h`, `25h+`), and on-screen keyboard **Search**.
  - Sorts: **Wishlist Priority**, **Biggest Discount**, **Price (Low → High)**, **Best vs Historical Low**, **Highest Rated**, **Highest Metacritic**, **Shortest to Beat (HLTB)**, **Recently Added**, and **Release Date**.
- **HowLongToBeat Integration**: Automatically fetches and caches Main Story, Main + Extras, and Completionist playtimes in SQLite.
- **IsThereAnyDeal Integration**: With an optional free ITAD API key, displays all-time historical lows, bundle counts, and live store-by-store offers (Steam, GOG, Fanatical, Humble, GMG, etc.) in the Game Detail modal.

## Installation
1. Build or download `build/decky-wishlist-browser.zip`.
2. Copy the ZIP to your SteamOS device (e.g. via Decky File Server into `/home/deck/Downloads`).
3. On your Steam Deck / SteamOS device: **Decky Menu → Settings → Developer → Install Plugin from ZIP**.

## Optional: Setting Up IsThereAnyDeal (Recommended)
1. Visit [isthereanydeal.com/dev/app/](https://isthereanydeal.com/dev/app/) and create a free app/API key.
2. Open **Quick Access Menu → Decky → Wishlist Browser → HLTB & IsThereAnyDeal**.
3. Paste your key into **IsThereAnyDeal API Key** and select **Save & Test ITAD Key**.

## Wishlist Privacy Note
Steam's public wishlist API works when your Steam Profile's **Game details** privacy setting is **Public**. If your profile is private, Wishlist Browser also attempts to read your signed-in client wishlist cache automatically, or you can specify a public **SteamID64 Override** in QAM settings.
