import React, { useEffect, useState } from "react";
import { call, openFilePicker, toaster } from "@decky/api";
import {
  ButtonItem,
  DropdownItem,
  Field,
  Navigation,
  PanelSection,
  PanelSectionRow,
  showModal,
  TextField,
  ToggleField,
} from "@decky/ui";
import { FaHeart } from "react-icons/fa";
import { ItadSetupModal } from "./ItadSetupModal";
import {
  detectCountryCode,
  detectCurrentSteamId,
  readClientWishlistAppIds,
} from "./steamClient";
import {
  WISHLIST_ROUTE,
  type DiagnosticsResponse,
  type HltbDisplayMode,
  type WishlistResponse,
  type WishlistSettings,
} from "./types";

const DEFAULT_SETTINGS: WishlistSettings = {
  itadApiKey: "",
  country: "AUTO",
  steamIdOverride: "",
  hltbDisplay: "main",
  autoFetchHltb: true,
  cardsPerRow: 3,
  maxPriceFilter: 20,
  defaultSort: "priority",
};

const HLTB_OPTIONS: { data: HltbDisplayMode; label: string }[] = [
  { data: "off", label: "Off" },
  { data: "main", label: "Main Story" },
  { data: "main_extra", label: "Main + Extras" },
  { data: "completionist", label: "Completionist" },
  { data: "all", label: "All Styles" },
];

const CARDS_PER_ROW_OPTIONS = [
  { data: 2, label: "2 Columns (Large)" },
  { data: 3, label: "3 Columns (Balanced)" },
  { data: 4, label: "4 Columns (Compact)" },
];

const MAX_PRICE_OPTIONS = [
  { data: 10, label: "$10 / €10" },
  { data: 15, label: "$15 / €15" },
  { data: 20, label: "$20 / €20" },
  { data: 30, label: "$30 / €30" },
  { data: 50, label: "$50 / €50" },
];

const COUNTRY_OPTIONS = [
  { data: "AUTO", label: "Auto (From Steam)" },
  { data: "US", label: "United States (US)" },
  { data: "GB", label: "United Kingdom (GB)" },
  { data: "DE", label: "Germany (DE)" },
  { data: "FR", label: "France (FR)" },
  { data: "CA", label: "Canada (CA)" },
  { data: "AU", label: "Australia (AU)" },
  { data: "JP", label: "Japan (JP)" },
  { data: "BR", label: "Brazil (BR)" },
  { data: "PL", label: "Poland (PL)" },
];

export const QamPanel: React.FC = () => {
  const [settings, setSettings] = useState<WishlistSettings>(DEFAULT_SETTINGS);
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [itadDraft, setItadDraft] = useState("");
  const [steamIdDraft, setSteamIdDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const detectedSteamId = detectCurrentSteamId();

  const refreshDiagnostics = async () => {
    try {
      const res = await call<[], DiagnosticsResponse>("get_diagnostics");
      setDiag(res);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    call<[], WishlistSettings>("get_settings")
      .then((loaded) => {
        setSettings(loaded);
        setItadDraft(loaded.itadApiKey || "");
        setSteamIdDraft(loaded.steamIdOverride || "");
      })
      .catch(() => {});
    refreshDiagnostics();
  }, []);

  const updateSettings = async (partial: Partial<WishlistSettings>) => {
    try {
      const saved = await call<[Partial<WishlistSettings>], WishlistSettings>(
        "save_settings",
        partial
      );
      setSettings(saved);
      refreshDiagnostics();
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Failed to save setting: ${String(err)}`,
      });
    }
  };

  const handleOpenWishlist = () => {
    try {
      Navigation.CloseSideMenus();
    } catch {
      // Ignore
    }
    Navigation.Navigate(WISHLIST_ROUTE);
  };

  const handleRefreshWishlist = async () => {
    setBusy(true);
    try {
      const country = await detectCountryCode();
      const clientIds = readClientWishlistAppIds();
      const res = await call<[string, string, number[], boolean], WishlistResponse>(
        "get_wishlist",
        detectedSteamId,
        country,
        clientIds,
        true
      );
      toaster.toast({
        title: "Wishlist Browser",
        body:
          res.status === "ok"
            ? `Refreshed ${res.totalCount} wishlist games (${res.country}).`
            : res.message || "Wishlist refresh failed.",
      });
      await refreshDiagnostics();
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Refresh error: ${String(err)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestItadKey = async () => {
    setBusy(true);
    try {
      await updateSettings({ itadApiKey: itadDraft.trim() });
      const res = await call<[string], { ok: boolean; message: string }>(
        "test_itad_key",
        itadDraft.trim()
      );
      toaster.toast({
        title: "IsThereAnyDeal",
        body: res.message,
      });
      await refreshDiagnostics();
    } finally {
      setBusy(false);
    }
  };

  const reloadSettingsFromBackend = async () => {
    try {
      const loaded = await call<[], WishlistSettings>("get_settings");
      setSettings(loaded);
      setItadDraft(loaded.itadApiKey || "");
      setSteamIdDraft(loaded.steamIdOverride || "");
      await refreshDiagnostics();
    } catch {
      // Ignore reload error
    }
  };

  const handleOpenQrSetup = () => {
    showModal(
      <ItadSetupModal
        onKeySaved={async () => {
          await reloadSettingsFromBackend();
        }}
      />
    );
  };

  const handleImportKeyFromFile = async () => {
    try {
      const picked = await openFilePicker(0, "/home/deck/Downloads", true, false);
      const targetPath = picked?.realpath || picked?.path;
      if (!targetPath) return;
      setBusy(true);
      const res = await call<[string], { ok: boolean; message: string; keySaved?: boolean }>(
        "import_itad_key_from_file",
        targetPath
      );
      toaster.toast({
        title: "IsThereAnyDeal",
        body: res.message,
      });
      if (res.keySaved) {
        await reloadSettingsFromBackend();
      }
    } catch {
      // Cancelled file picker or read error
    } finally {
      setBusy(false);
    }
  };

  const handleClearCache = async () => {
    setBusy(true);
    try {
      const res = await call<[], { ok: boolean; message: string }>("clear_cache");
      toaster.toast({
        title: "Wishlist Browser",
        body: res.message,
      });
      await refreshDiagnostics();
    } finally {
      setBusy(false);
    }
  };

  const handleResetSettings = async () => {
    setBusy(true);
    try {
      const reset = await call<[], WishlistSettings>("reset_settings");
      setSettings(reset);
      setItadDraft(reset.itadApiKey || "");
      setSteamIdDraft(reset.steamIdOverride || "");
      toaster.toast({
        title: "Wishlist Browser",
        body: "Settings reset to defaults.",
      });
      await refreshDiagnostics();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {/* Section 1: Launch & Status (status kept ABOVE buttons so controller never skips it) */}
      <PanelSection title="Wishlist Browser">
        <PanelSectionRow>
          <Field
            label="Status"
            childrenLayout="below"
            description={
              <span style={{ display: "block", lineHeight: 1.35 }}>
                SteamID: {settings.steamIdOverride || detectedSteamId || "Not detected"} · ITAD:{" "}
                {settings.itadApiKey ? "Key Configured" : "No Key (Steam-only)"} · Cached:{" "}
                {diag
                  ? `${diag.storeCachedCount} store / ${diag.hltbCachedCount} HLTB / ${diag.metacriticCachedCount ?? 0} MC`
                  : "..."}
              </span>
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={handleOpenWishlist}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <FaHeart /> Open Wishlist Browser
            </span>
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={handleRefreshWishlist}>
            {busy ? "Working..." : "Refresh Wishlist Now"}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>

      {/* Section 2: HLTB & ITAD Integrations */}
      <PanelSection title="HLTB & IsThereAnyDeal">
        <PanelSectionRow>
          <TextField
            label="IsThereAnyDeal API Key"
            description="Free key at isthereanydeal.com/dev/app/ for Historical Lows & multi-store prices."
            value={itadDraft}
            bIsPassword
            bShowClearAction
            onChange={(e) => setItadDraft(e.target.value)}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={handleTestItadKey}>
            Save & Test ITAD Key
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={busy}
            description="Open a QR link from your phone or PC on the same Wi-Fi to paste the key."
            onClick={handleOpenQrSetup}
          >
            Setup ITAD Key from Phone / PC (QR)
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={busy}
            description="Pick a .txt file (e.g. itad-key.txt in /home/deck/Downloads) containing your key."
            onClick={handleImportKeyFromFile}
          >
            Import ITAD Key from .txt File
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="HLTB Card Display"
            layout="below"
            childrenContainerWidth="max"
            rgOptions={HLTB_OPTIONS}
            selectedOption={settings.hltbDisplay}
            onChange={(opt) =>
              opt?.data && updateSettings({ hltbDisplay: opt.data as HltbDisplayMode })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ToggleField
            label="Auto-Fetch HLTB Times"
            description="Fetch HowLongToBeat times lazily for visible wishlist cards."
            checked={settings.autoFetchHltb}
            onChange={(val) => updateSettings({ autoFetchHltb: val })}
          />
        </PanelSectionRow>
      </PanelSection>

      {/* Section 3: Layout & Account */}
      <PanelSection title="Display & Account">
        <PanelSectionRow>
          <DropdownItem
            label="Cards Per Row"
            layout="below"
            childrenContainerWidth="max"
            rgOptions={CARDS_PER_ROW_OPTIONS}
            selectedOption={settings.cardsPerRow}
            onChange={(opt) => opt?.data && updateSettings({ cardsPerRow: Number(opt.data) })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Max Price Quick Filter"
            layout="below"
            childrenContainerWidth="max"
            rgOptions={MAX_PRICE_OPTIONS}
            selectedOption={settings.maxPriceFilter}
            onChange={(opt) =>
              opt?.data && updateSettings({ maxPriceFilter: Number(opt.data) })
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <DropdownItem
            label="Store Country"
            layout="below"
            childrenContainerWidth="max"
            rgOptions={COUNTRY_OPTIONS}
            selectedOption={settings.country}
            onChange={(opt) => opt?.data && updateSettings({ country: String(opt.data) })}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <TextField
            label="SteamID64 Override (Optional)"
            description="Leave blank to use your currently signed-in Steam account."
            value={steamIdDraft}
            bShowClearAction
            onChange={(e) => setSteamIdDraft(e.target.value)}
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={busy}
            onClick={() => updateSettings({ steamIdOverride: steamIdDraft.trim() })}
          >
            Save SteamID Override
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>

      {/* Section 4: Maintenance */}
      <PanelSection title="Maintenance">
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={handleClearCache}>
            Clear Cached Store, ITAD & HLTB Data
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={handleResetSettings}>
            Reset Settings to Defaults
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
};
