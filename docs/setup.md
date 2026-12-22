# Optional services and backups

[Back to Wishlist Browser](../README.md)

Open **Settings** in Quick Access, or press **Y** in the browser and switch to **Services & data** with **LB / RB**. Every choice in Settings saves as soon as you make it. A typed API key or SteamID override is the exception: use **Test & save** or **Save** beside the field. Switching tabs keeps what you typed, the footer names any unsaved field, and **Done** asks before discarding it. Press **B** inside Storefronts or Ignored apps to return to Services.

## IsThereAnyDeal prices

1. Visit [isthereanydeal.com/dev/app/](https://isthereanydeal.com/dev/app/) and create a free app/API key.
2. Open **Services & data → IsThereAnyDeal**.
3. Choose how to add your key.
   - **Phone / PC (QR)**: Select **Phone / PC** and scan the QR code from a device on the same trusted Wi-Fi network. The temporary setup server expires automatically.
   - **`.txt` File Import**: Save the key into `/home/deck/Downloads/itad-key.txt` and select **.txt file**.
   - **Paste / Type**: Enter the key in **API key** and select **Test & save**.

   Each route tests the key before saving it. If the test fails, your previous key stays in use. **Discard draft** restores it to the field. To remove a saved key, clear the field and select **Remove key**.

Select **Storefronts** in the IsThereAnyDeal card to limit the shops included in comparisons. Press **Y** in the browser and open **Browsing & deals** to change your DRM preference.

If the plugin can’t read its saved settings, it starts with the defaults. The next time you change a setting, the old file is kept as `settings.damaged-<number>.json` in `~/homebrew/settings/decky-wishlist-browser/`. It can still contain your API key, so delete it once you no longer need it.

## Service status

**Services & data → Service Status** shows the wishlist SteamID, Steam and HowLongToBeat cache counts, and whether the latest lookup worked for Steam, IsThereAnyDeal, HowLongToBeat, Metacritic and ProtonDB. If one failed, it shows the reason and when the service last worked. **Steam client** names any internal Steam parts the plugin can no longer find, usually after a Steam update.

The list starts again when Decky restarts. A service stays on **Not contacted yet** while its data comes from the cache. Open a game's details to trigger new lookups, then select **Refresh**. The first failure of each outage is also written to the plugin's Decky log.

## Restoring ignored games

Open **Services & data → Data & Maintenance → Ignored apps**. Restoring a game also asks Steam to remove its ignored status. **Restore all** asks for confirmation before updating either list. To restore locally hidden For You games separately, use **Discover → For You → Recommendations → Restore hidden recommendations**.

## Backup and restore

**Services & data → Data & Maintenance → Backup & restore** saves JSON files to `~/Downloads/Wishlist Browser/`. Copy a file to the same folder on another device, sign in to the same Steam account, refresh the file list and select a backup to preview it. Weekly backups run on browser open when enabled. The newest five automatic backups are kept separately from manual files.

**Merge** combines collection memberships, presets, hidden recommendations and feedback while keeping local preferences. **Replace** also restores card layout, browsing, region and shop preferences, and asks for confirmation before overwriting your data. Reopen the browser after restoring. Backups exclude API keys, account links, price caches, change history and old alert rules. Restoring never edits your Steam wishlist.

## Connected Libraries (Heroic)

1. Sign in to Epic, GOG or Amazon in Heroic Games Launcher and refresh the library there.
2. Open **Services & data → Connected Libraries**. Enable **Read Heroic libraries** for the current Steam account.
3. Check the title count and cache date for each store. **Rescan** reads the local files again. Opening or refreshing the browser also reads them.

Cards show store icons and Game Details lists the matching platforms alongside Steam Family availability. Use **Filters → Owned elsewhere** in Wishlist or Discover to hide matches or show only matches. **Hide owned games in For You** also applies to similar games. Selecting **Owned only** overrides this preference. The recommendation preference starts off.

Matches use normalised titles. A recognised edition suffix can produce a separate **Other edition** label, which never hides a game. This is a hint, not proof of a licence. Identically named games, renamed releases and regional titles can match incorrectly.

The integration reads only Heroic’s local Epic, GOG and Amazon game lists (including uninstalled titles) from the native or Flatpak configuration. It does not log in to these services, read credentials or upload your Heroic library. Heroic’s local caches can be stale or belong to a different launcher user. Enabling the integration on a different Steam account replaces the previous link. Turn it off to stop reading the files.
