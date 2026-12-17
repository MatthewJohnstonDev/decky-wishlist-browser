# Optional services and backups

[Back to Wishlist Browser](../README.md)

Open **Settings** in Quick Access, or press **Y** in the browser and switch to **Services & data** with **LB / RB**. Service changes take effect immediately.

## IsThereAnyDeal prices

1. Visit [isthereanydeal.com/dev/app/](https://isthereanydeal.com/dev/app/) and create a free app/API key.
2. Open **Services & data → IsThereAnyDeal**.
3. Choose how to add your key.
   - **Phone / PC (QR)**: Select **Setup ITAD Key from Phone / PC (QR)** and scan the QR code from a device on the same trusted Wi-Fi network. The temporary setup server expires automatically.
   - **`.txt` File Import**: Save the key into `/home/deck/Downloads/itad-key.txt` and select **Import ITAD Key from .txt File**.
   - **Paste / Type**: Enter the key in **IsThereAnyDeal API Key** and select **Save & Test ITAD Key**.

Choose **ITAD Storefronts** under **Services & data** to limit the shops included in comparisons. Press **Y** in the browser and open **Functionality** to change your DRM preference.

## ITAD Waitlist

An API key for price data and OAuth access to a personal Waitlist are separate. To authorise the latter, use **Services & data → Connect ITAD Waitlist**.

1. Open [ITAD apps](https://isthereanydeal.com/dev/app/) and configure the OAuth redirect URL as `http://127.0.0.1:34827/callback`.
2. Enter the OAuth client ID and client secret if required, then select **Authorize Waitlist access**. Complete the prompt on this Deck within five minutes. The callback listens on this device only. The link uses the [ITAD API](https://docs.isthereanydeal.com/) with Waitlist read and write permissions.
3. Open **Wishlist → ITAD Waitlist** to review Steam, ITAD, both lists or differences. Select a game or review the matching batch, deselect unwanted titles and confirm. Only unique Steam app matches are offered for import. **Game actions → ITAD Waitlist** handles individual additions and removals. Discover also offers **Add to both**.
4. Optionally enable copying new Steam additions made through Wishlist Browser to ITAD. Removals never propagate automatically. Manage notification rules at ITAD. Disconnect in Settings to remove local OAuth credentials for this Steam account.

## Service status

**Services & data → Service Status** shows whether the latest lookup worked for Steam, IsThereAnyDeal, HowLongToBeat, Metacritic and ProtonDB. If one failed, it shows the reason and when the service last worked. **Steam client** names any internal Steam parts the plugin can no longer find, usually after a Steam update.

The list starts again when Decky restarts. A service stays on **Not contacted yet** while its data comes from the cache. Open a game's details to trigger new lookups, then choose **Refresh status**. The first failure of each outage is also written to the plugin's Decky log.

## Backup and restore

**Services & data → Data & Maintenance → Backup & restore** saves JSON files to `~/Downloads/Wishlist Browser/`. Copy a file to the same folder on another device, sign in to the same Steam account, refresh the file list and select a backup to preview it. Weekly backups run on browser open when enabled. The newest five automatic backups are kept separately from manual files.

**Merge** combines collection memberships, presets, hidden recommendations and feedback while keeping local preferences. **Replace** also restores card layout, browsing, region and shop preferences. Reopen the browser after restoring. Backups exclude API keys, OAuth credentials, account links, price caches, change history and old alert rules. Restoring never edits either online list.

## Connected Libraries (Heroic)

1. Sign in to Epic, GOG or Amazon in Heroic Games Launcher and refresh the library there.
2. Open **Services & data → Connected Libraries**. Enable **Read Heroic libraries** for the current Steam account.
3. Check the title count and cache date for each store. **Rescan libraries** reads the local files again. Opening or refreshing the browser also reads them.

Cards show store icons and Game Details lists the matching platforms alongside Steam Family availability. Use **Filters → Owned elsewhere** in Wishlist or Discover to hide matches or show only matches. **Hide owned games in For You** also applies to similar games. Selecting **Owned only** overrides this preference. The recommendation preference starts off.

Matches use normalised titles. A recognised edition suffix can produce a separate **Other edition** label, which never hides a game. This is a hint, not proof of a licence. Identically named games, renamed releases and regional titles can match incorrectly.

The integration reads only Heroic’s local Epic, GOG and Amazon game lists (including uninstalled titles) from the native or Flatpak configuration. It does not log in to these services, read credentials or upload your Heroic library. Heroic’s local caches can be stale or belong to a different launcher user. Enabling the integration on a different Steam account replaces the previous link. Turn it off to stop reading the files.
