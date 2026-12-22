import { getSession, publishSettings, useSessionField } from "./browserSession";
import { readTrailerPreference, saveTrailerPreference } from "./trailerPreferences";
import { CardPreview } from "./CardPreview";
import { Divider, SettingsCard, ToggleRow } from "./settingsControls";
import { ServiceSettings, type PendingServiceFields } from "./ServiceSettings";
import { call, toaster } from "@decky/api";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useWheelHidesFocus } from "./wheelFocus";
import { ButtonHint, useInputWatcher } from "./inputMode";
import { THEME_ROOT } from "./theme";
import {
  showModal, ConfirmModal,
  DialogBody,
  DialogButtonPrimary,
  DialogFooter,
  Dropdown,
  Focusable,
  GamepadButton,
  ModalRoot,
  NavEntryPositionPreferences,
} from "@decky/ui";
import {
  FaBell,
  FaCheck,
  FaClock,
  FaCog,
  FaEye,
  FaGlobe,
  FaList,
  FaSlidersH,
  FaThLarge,
  FaVideo,
} from "react-icons/fa";
import {
  DEFAULT_VIEW,
  type CardField,
  type CardView,
  type HltbDisplayMode,
  type ItadDrmFilter,
  type NewDealsFilterMode,
  type NewDealsNotifyMode,
  type SortMode,
  type WishlistSettings,
} from "./types";

const DEFAULT_SORT_OPTIONS: { data: SortMode; label: string }[] = [
  { data: "discount", label: "Biggest Discount" },
  { data: "savings", label: "Biggest Savings (Amount Off)" },
  { data: "priority", label: "Wishlist Priority" },
  { data: "price_asc", label: "Price (Low → High)" },
  { data: "best_buys", label: "Best Buys" },
  { data: "ending_soon", label: "Ending Soon" },
  { data: "deal_score", label: "Best vs All-time Low" },
  { data: "reviews", label: "Highest Rated" },
  { data: "metacritic", label: "Highest Metacritic" },
  { data: "hltb_asc", label: "Shortest to Beat (HLTB)" },
  { data: "release_date", label: "Release Date (Newest)" },
  { data: "release_date_asc", label: "Release Date (Oldest)" },
  { data: "date_added", label: "Recently Added" },
];

const HLTB_OPTIONS: { data: HltbDisplayMode; label: string }[] = [
  { data: "off", label: "Off" },
  { data: "main", label: "Main" },
  { data: "main_extra", label: "Main + Extras" },
  { data: "completionist", label: "Completionist" },
  { data: "all", label: "All Styles" },
];

const CARDS_PER_ROW_OPTIONS: { data: number; label: string; hint: string }[] = [
  { data: 2, label: "2", hint: "Large" },
  { data: 3, label: "3", hint: "Balanced" },
  { data: 4, label: "4", hint: "Compact" },
];

const ITAD_DRM_OPTIONS: { data: ItadDrmFilter; label: string }[] = [
  { data: "all", label: "All Platforms" },
  { data: "steam", label: "Steam Keys" },
  { data: "steam_gog", label: "Steam & GOG" },
];

const NEW_DEALS_FILTER_OPTIONS: { data: NewDealsFilterMode; label: string }[] = [
  { data: "any", label: "Any price drop" },
  { data: "near_low", label: "Great deals" },
  { data: "all_time_low", label: "All-time low" },
];

const NEW_DEALS_NOTIFY_OPTIONS: { data: NewDealsNotifyMode; label: string }[] = [
  { data: "off", label: "Off" },
  { data: "any", label: "Any price drop" },
  { data: "near_low", label: "Great deals" },
  { data: "all_time_low", label: "All-time low" },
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

const FIELD_LABELS: Record<CardField, string> = {
  reviews: "Steam reviews",
  playtime: "Playtime",
  family: "Steam Family",
  low: "All-time low",
  release: "Release date",
  metacritic: "Metacritic",
  controller: "Controller support",
};

const ALL_FIELDS = Object.keys(FIELD_LABELS) as CardField[];

const PRESETS: Record<"Compact" | "Standard" | "Detailed", CardField[]> = {
  Compact: [],
  Standard: DEFAULT_VIEW.fields,
  Detailed: ALL_FIELDS,
};

const SETTINGS_MODAL_CSS = THEME_ROOT + `
.dwb-settings-modal {
  width: min(720px, calc(100vw - 80px)) !important;
  max-width: min(720px, calc(100vw - 80px)) !important;
  max-height: calc(100vh - 100px) !important;
  padding: 14px 18px !important;
  overflow-y: auto !important;
  box-sizing: border-box !important;
}
.dwb-settings-modal:has(.dwb-display) {
  width:min(980px, calc(100vw - 48px)) !important;
  max-width:min(980px, calc(100vw - 48px)) !important;
}
.dwb-display { display:grid; grid-template-columns:minmax(0,1fr) 294px; gap:18px; }
.dwb-display[data-columns="3"] { grid-template-columns:minmax(0,1fr) 356px; }
.dwb-display[data-columns="2"] { grid-template-columns:minmax(0,1fr) 398px; }
.dwb-display-controls { display:flex; flex-direction:column; gap:10px; min-width:0; }
@media(max-width:955px) {
  .dwb-settings-modal .dwb-display { grid-template-columns:minmax(0,1fr); }
  .dwb-display .dwb-preview { position:static; max-width:100%; width:320px; justify-self:center; }
}
.dwb-settings-modal [class*="DialogContent_InnerWidth"] {
  max-width: 100% !important;
  width: 100% !important;
  box-sizing: border-box !important;
}
.dwb-settings-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  box-sizing: border-box;
  color: #d5e2ed;
}
.dwb-settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.dwb-settings-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 17px;
  font-weight: 800;
  color: #ffffff;
}
.dwb-settings-badge {
  font-size: 11px;
  font-weight: 700;
  color: #cfeaff;
  background: rgba(102, 192, 244, 0.22);
  border: 1px solid rgba(102, 192, 244, 0.52);
  border-radius: 999px;
  padding: 2px 9px;
}
.dwb-settings-tabs {
  display: flex !important;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  margin-bottom: 12px;
  background: rgba(0, 0, 0, 0.28);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 9px;
}
.dwb-settings-bumper {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  min-width: 26px;
  padding: 2px 6px;
  border: 1.5px solid rgba(198, 212, 223, 0.72);
  border-radius: 9px 4px 4px 4px;
  color: #b7cadb;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.1;
  user-select: none;
}
.dwb-settings-bumper.is-right {
  border-radius: 4px 9px 4px 4px;
}
.dwb-settings-bumper.is-key {
  border-radius: 4px;
  white-space: nowrap;
}
.dwb-settings-modal {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:root[data-dwb-input=pointer] .dwb-settings-modal {
  scrollbar-color: rgba(var(--dwb-accent), 0.55) transparent;
}
:root[data-dwb-input=pointer] :is(.dwb-settings-tab, .dwb-settings-pill, .dwb-settings-check, .dwb-settings-toggle-row):not(.is-active):hover {
  background: rgba(255, 255, 255, 0.07);
}
.dwb-settings-tab {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 7px 10px;
  border-radius: 6px;
  font-size: 15px;
  font-weight: 700;
  color: #a9bfd2;
  background: transparent;
  border: 2px solid transparent;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.dwb-settings-tab.is-active {
  background: rgba(102, 192, 244, 0.22);
  border-color: rgba(102, 192, 244, 0.58);
  color: #ffffff;
}
.dwb-settings-tab.dwb-focused,
.dwb-settings-tab.gpfocus {
  border-color: #ffffff !important;
  box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.55);
  outline: none;
}
.dwb-settings-body {
  flex: 0 0 auto !important;
  padding: 0 !important;
  margin: 0 !important;
  overflow: visible !important;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dwb-settings-card {
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(102, 192, 244, 0.16);
  border-radius: 9px;
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dwb-settings-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dwb-settings-kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: #66c0f4;
}
.dwb-settings-meta {
  font-size: 13px;
  font-weight: 600;
  color: #9cb5c9;
}
.dwb-settings-divider {
  height: 1px;
  background: rgba(255, 255, 255, 0.08);
  margin: 0;
}
.dwb-settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.dwb-settings-row.is-stacked {
  flex-direction: column;
  align-items: stretch;
  gap: 7px;
}
.dwb-settings-row.is-muted {
  opacity: 0.48;
}
.dwb-settings-label-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.dwb-settings-label {
  font-size: 15px;
  font-weight: 700;
  color: #eaf2f8;
  line-height: 1.25;
}
.dwb-settings-desc {
  font-size: 13px;
  color: #b4c8d8;
  line-height: 1.3;
}
.dwb-settings-seg-group {
  display: flex !important;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.dwb-settings-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  background: rgba(255, 255, 255, 0.07);
  color: #c6d4df;
  border: 2px solid transparent;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.dwb-settings-pill.is-active {
  background: rgba(102, 192, 244, 0.24);
  color: #ffffff;
  border-color: rgba(102, 192, 244, 0.72);
}
.dwb-settings-pill.is-disabled {
  pointer-events: none;
  cursor: default;
}
.dwb-settings-pill.dwb-focused,
.dwb-settings-pill.gpfocus {
  border-color: #ffffff !important;
  box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.55);
  outline: none;
}
.dwb-settings-pill small {
  font-size: 11px;
  font-weight: 500;
  opacity: 0.78;
}
.dwb-settings-field-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dwb-settings-field-row {
  display: grid !important;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.dwb-settings-check {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 600;
  color: #c6d4df;
  background: rgba(255, 255, 255, 0.06);
  border: 2px solid transparent;
  cursor: pointer;
  user-select: none;
  box-sizing: border-box;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.dwb-settings-check.is-active {
  background: rgba(102, 192, 244, 0.2);
  border-color: rgba(102, 192, 244, 0.65);
  color: #ffffff;
}
.dwb-settings-check.dwb-focused,
.dwb-settings-check.gpfocus {
  border-color: #ffffff !important;
  box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.55);
  outline: none;
}
.dwb-settings-check-box {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  background: rgba(0, 0, 0, 0.35);
  border: 1.5px solid rgba(198, 212, 223, 0.45);
  color: #0e1a26;
}
.dwb-settings-check.is-active .dwb-settings-check-box {
  background: #66c0f4;
  border-color: #66c0f4;
}
.dwb-settings-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.04);
  border: 2px solid transparent;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}
.dwb-settings-toggle-row.is-active {
  background: rgba(102, 192, 244, 0.11);
  border-color: rgba(102, 192, 244, 0.35);
}
.dwb-settings-toggle-row.dwb-focused,
.dwb-settings-toggle-row.gpfocus {
  border-color: #ffffff !important;
  box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.55);
  outline: none;
}
.dwb-settings-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.dwb-settings-switch-track {
  width: 38px;
  height: 21px;
  border-radius: 999px;
  padding: 2px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  background: rgba(255, 255, 255, 0.18);
  transition: background-color 0.14s ease;
}
.dwb-settings-toggle-row.is-active .dwb-settings-switch-track {
  background: #66c0f4;
  justify-content: flex-end;
}
.dwb-settings-switch-thumb {
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
}
.dwb-settings-switch-text {
  font-size: 11px;
  font-weight: 800;
  min-width: 24px;
  text-align: right;
  color: #9bb3c7;
}
.dwb-settings-toggle-row.is-active .dwb-settings-switch-text {
  color: #8fd3ff;
}
.dwb-service-settings .dwb-settings-pill.is-disabled {
  opacity: 0.5;
}
.dwb-settings-pill.is-danger {
  color: #f4b8b6;
  background: rgba(217, 83, 79, 0.14);
}
.dwb-settings-pill.is-danger.dwb-focused,
.dwb-settings-pill.is-danger.gpfocus {
  background: rgba(217, 83, 79, 0.3);
  color: #ffffff;
}
.dwb-settings-toggle-row.is-disabled {
  opacity: 0.48;
  cursor: default;
}
.dwb-settings-subhead {
  display: flex !important;
  align-items: center;
  gap: 10px;
}
.dwb-settings-subhead-title {
  font-size: 14px;
  font-weight: 800;
  color: #ffffff;
}
.dwb-settings-alert {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid rgba(var(--dwb-danger-rgb), 0.5);
  border-radius: 7px;
  background: rgba(var(--dwb-danger-rgb), 0.15);
  color: #ffe9e6;
  font-size: 13px;
  line-height: 1.35;
}
.dwb-settings-alert strong {
  font-size: 14px;
}
.dwb-settings-input-row {
  display: flex !important;
  align-items: center;
  gap: 8px;
}
.dwb-settings-input {
  flex: 1;
  min-width: 0;
}
.dwb-settings-input > div,
.dwb-settings-input input {
  width: 100% !important;
  box-sizing: border-box !important;
}
.dwb-settings-status-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border-radius: 7px;
  background: rgba(0, 0, 0, 0.2);
}
.dwb-settings-status-main {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}
.dwb-settings-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: #6c8297;
}
.dwb-settings-status-dot.is-ok { background: #8fd18b; }
.dwb-settings-status-dot.is-error { background: #e06c66; }
.dwb-settings-status-dot.is-pending { background: #66c0f4; }
.dwb-settings-status-name {
  font-weight: 700;
  color: #eaf2f8;
}
.dwb-settings-status-state {
  margin-left: auto;
  text-align: right;
  color: #93abc0;
  min-width: 0;
  overflow-wrap: anywhere;
}
.dwb-settings-status-state.is-ok { color: #8fd18b; }
.dwb-settings-status-state.is-error { color: #f4b8b6; }
.dwb-settings-status-detail {
  margin: 1px 0 2px 16px;
  font-size: 11.5px;
  line-height: 1.3;
  color: #8aa3b8;
  overflow-wrap: anywhere;
}
.dwb-service-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dwb-settings-dropdown {
  flex: 0 0 235px;
  min-width: 0;
}
.dwb-settings-dropdown > div,
.dwb-settings-dropdown button,
.dwb-settings-dropdown [role="button"] {
  width: 100% !important;
  min-width: 0 !important;
  box-sizing: border-box !important;
}
.dwb-settings-note {
  font-size: 11.5px;
  color: #8aa3b8;
  line-height: 1.35;
  padding: 2px 4px 0;
}
.dwb-settings-error {
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(217, 83, 79, 0.16);
  border: 1px solid rgba(217, 83, 79, 0.45);
  color: #f4b8b6;
  font-size: 12.5px;
}
.dwb-settings-footer {
  flex-shrink: 0 !important;
  margin-top: 12px !important;
  padding-top: 10px !important;
  padding-bottom: 8px !important;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.dwb-settings-footer-bar {
  display: flex !important;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
}
.dwb-settings-summary {
  font-size: 14px;
  color: #9ab3c7;
  min-width: 0;
  line-height: 1.35;
  white-space: normal;
}
.dwb-settings-footer-actions {
  display: flex !important;
  align-items: center;
  gap: 8px;
  flex: none;
}
.dwb-settings-footer-actions button {
  width: auto !important;
  min-width: 96px !important;
  padding: 7px 15px !important;
}
`;

interface Props {
  initial: CardView;
  initialTab?: SettingsTab;
  settings: WishlistSettings;
  syncSession?: boolean;
  onSave: (changes: Partial<WishlistSettings>) => Promise<void>;
  closeModal?: () => void;
}

const SETTINGS_TABS = ["display", "functionality", "services"] as const;
type SettingsTab = typeof SETTINGS_TABS[number];

export function openSettings(initialTab: SettingsTab) {
  const { settings } = getSession();
  return showModal(
    <ViewModal initial={settings.cardView ?? DEFAULT_VIEW} settings={settings} initialTab={initialTab} syncSession
      onSave={async changes => {
        const saved = await call<[Partial<WishlistSettings>], WishlistSettings>("save_settings", changes);
        publishSettings(saved, !!changes.defaultSort);
      }} />
  );
}

export function ViewModal({
  initial: initialView,
  settings: original,
  initialTab = "display",
  syncSession = false,
  onSave,
  closeModal,
}: Props) {
  const [sessionSettings] = useSessionField("settings");
  const headerRef = useRef<HTMLDivElement>(null);
  useWheelHidesFocus(headerRef);
  useInputWatcher(headerRef);
  // What is saved. From QAM and the browser this follows the session, so settings that load
  // after the modal opens still show up.
  const [localSettings, setLocalSettings] = useState<WishlistSettings>(() => ({ ...original, cardView: initialView }));
  const saved = syncSession ? sessionSettings : localSettings;
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [visitedServices, setVisitedServices] = useState(initialTab === "services");
  const [pendingFields, setPendingFields] = useState<PendingServiceFields>(null);
  const serviceBack = useRef<(() => void) | null>(null);
  useEffect(() => { if (activeTab === "services") setVisitedServices(true); }, [activeTab]);
  const [playback, setPlayback] = useState(() => ({
    autoplay: readTrailerPreference("autoplay"), sound: readTrailerPreference("sound"),
  }));
  const playbackKeys = ["autoplay", "sound"] as const;

  // Every choice saves straight away. Changes still on their way show at once, and saves run
  // one at a time so a quick run of choices arrives in order. If one fails, what is saved shows again.
  const [unsaved, setUnsaved] = useState<Partial<WishlistSettings>>({});
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const queue = useRef<Promise<void>>(Promise.resolve());
  const inFlight = useRef(0);
  const failed = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const draft = { ...saved, ...unsaved };
  const view = draft.cardView ?? DEFAULT_VIEW;
  const { layout, fields: selected } = view;

  const commit = (patch: Partial<WishlistSettings>) => {
    setUnsaved(prev => ({ ...prev, ...patch }));
    setStatus("saving");
    inFlight.current += 1;
    queue.current = queue.current.then(async () => {
      try {
        await onSave(patch);
        setLocalSettings(prev => ({ ...prev, ...patch }));
      } catch {
        failed.current = true;
      }
      inFlight.current -= 1;
      if (inFlight.current > 0) return;
      const ok = !failed.current;
      failed.current = false;
      setUnsaved({});
      setStatus(ok ? "saved" : "error");
      if (!ok && !mounted.current) toaster.toast({ title: "Wishlist Browser", body: "Couldn’t save settings." });
    });
  };
  const setView = (next: Partial<CardView>) => commit({ cardView: { ...view, ...next } });
  const toggleField = (field: CardField) =>
    setView({ fields: selected.includes(field) ? selected.filter(item => item !== field) : [...selected, field] });
  const setPlaybackPreference = (key: typeof playbackKeys[number], value: boolean) => {
    saveTrailerPreference(key, value);
    setPlayback(prev => ({ ...prev, [key]: value }));
  };

  const matchedPreset = useMemo(() => {
    for (const [name, items] of Object.entries(PRESETS)) {
      if (items.length === selected.length && items.every((item) => selected.includes(item))) {
        return name;
      }
    }
    return null;
  }, [selected]);

  const close = () => {
    if (!pendingFields) return closeModal?.();
    showModal(<ConfirmModal strTitle="Discard unsaved changes?"
      strDescription={`Your ${pendingFields} isn’t saved yet. Save it in Services & data before closing.`}
      strOKButtonText="Discard" strCancelButtonText="Keep editing" bDestructiveWarning onOK={() => closeModal?.()} />);
  };
  const back = () => {
    if (activeTab === "services" && serviceBack.current) serviceBack.current();
    else close();
  };

  const handleButtonDown = (event: any) => {
    const button = event?.detail?.button;
    const isRepeat = event?.detail?.is_repeat;
    const lb = typeof GamepadButton?.BUMPER_LEFT === "number" ? GamepadButton.BUMPER_LEFT : 5;
    const rb = typeof GamepadButton?.BUMPER_RIGHT === "number" ? GamepadButton.BUMPER_RIGHT : 6;
    if (button !== lb && button !== rb) return;
    event.stopPropagation?.();
    event.preventDefault?.();
    if (isRepeat) return;
    const step = button === lb ? -1 : 1;
    setActiveTab(prev => SETTINGS_TABS[(SETTINGS_TABS.indexOf(prev) + step + SETTINGS_TABS.length) % SETTINGS_TABS.length]);
  };

  const layoutSummary =
    layout === "grid" ? `Grid · ${draft.cardsPerRow} cols` : "List view";
  const fieldsSummary = matchedPreset
    ? `${matchedPreset} · ${selected.length} ${selected.length === 1 ? "field" : "fields"}`
    : `Custom · ${selected.length} ${selected.length === 1 ? "field" : "fields"}`;
  let footerSummary = "Changes save as you make them.";
  if (status === "error") footerSummary = "Couldn’t save the last change, so it was undone.";
  else if (status === "saving") footerSummary = "Saving…";
  else if (pendingFields) {
    if (activeTab !== "services") footerSummary = `Unsaved ${pendingFields} in Services & data`;
    else if (pendingFields === "SteamID") footerSummary = "Save your SteamID with its Save button.";
    else footerSummary = `Unsaved ${pendingFields} · Use the button beside each field.`;
  } else if (status === "saved") footerSummary = "All changes saved.";
  const playtimeEnabled = selected.includes("playtime");

  return (
    <ModalRoot className="dwb-settings-modal" closeModal={closeModal} onCancel={back}>
      <style>{SETTINGS_MODAL_CSS}</style>
      <Focusable
        className="dwb-settings-shell"
        flow-children="column"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        onButtonDown={handleButtonDown}
      >
        <div ref={headerRef} className="dwb-settings-header">
          <div className="dwb-settings-title">
            <FaSlidersH color="#66c0f4" size={14} aria-hidden="true" />
            <span>Settings</span>
            {pendingFields && <span className="dwb-settings-badge">Unsaved changes</span>}
          </div>
        </div>

        <Focusable
          flow-children="row"
          className="dwb-settings-tabs"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        >
          <ButtonHint button="LB" className="dwb-settings-bumper" label="Previous tab" />
          <Focusable
            className={`dwb-settings-tab${activeTab === "display" ? " is-active" : ""}`}
            focusClassName="dwb-focused"
            aria-selected={activeTab === "display"}
            onActivate={() => setActiveTab("display")}
            onClick={() => setActiveTab("display")}
          >
            <FaEye size={12} aria-hidden="true" />
            <span>Display</span>
          </Focusable>
          <Focusable
            className={`dwb-settings-tab${activeTab === "functionality" ? " is-active" : ""}`}
            focusClassName="dwb-focused"
            aria-selected={activeTab === "functionality"}
            onActivate={() => setActiveTab("functionality")}
            onClick={() => setActiveTab("functionality")}
          >
            <FaCog size={12} aria-hidden="true" />
            <span>Browsing &amp; deals</span>
          </Focusable>
          <Focusable
            className={`dwb-settings-tab${activeTab === "services" ? " is-active" : ""}`}
            focusClassName="dwb-focused"
            aria-selected={activeTab === "services"}
            onActivate={() => setActiveTab("services")}
            onClick={() => setActiveTab("services")}
          >
            <FaGlobe size={12} aria-hidden="true" />
            <span>Services &amp; data</span>
          </Focusable>
          <ButtonHint button="RB" className="dwb-settings-bumper is-right" label="Next tab" />
        </Focusable>

        <DialogBody className="dwb-settings-body">
          {(visitedServices || activeTab === "services") && (
            <ServiceSettings active={activeTab === "services"} back={serviceBack} onDirty={setPendingFields} onReset={reset => {
              setLocalSettings({ ...reset, cardView: reset.cardView ?? DEFAULT_VIEW });
              setUnsaved({});
            }} />
          )}
          {activeTab === "services" ? null : activeTab === "display" ? (
            <div className="dwb-display" data-columns={layout === "list" ? 1 : draft.cardsPerRow}>
              <div className="dwb-display-controls">
              <section className="dwb-settings-card">
                <div className="dwb-settings-card-head">
                  <span className="dwb-settings-kicker">
                    <FaThLarge size={10} aria-hidden="true" /> Layout
                  </span>
                  <span className="dwb-settings-meta">{layoutSummary}</span>
                </div>

                <div className="dwb-settings-row">
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">View mode</span>
                    <span className="dwb-settings-desc">Choose visual cover cards or dense single-line rows.</span>
                  </div>
                  <Focusable flow-children="row" className="dwb-settings-seg-group">
                    <Focusable
                      className={`dwb-settings-pill${layout === "grid" ? " is-active" : ""}`}
                      focusClassName="dwb-focused"
                      aria-pressed={layout === "grid"}
                      onActivate={() => setView({ layout: "grid" })}
                      onClick={() => setView({ layout: "grid" })}
                    >
                      <FaThLarge size={11} aria-hidden="true" />
                      <span>Grid</span>
                    </Focusable>
                    <Focusable
                      className={`dwb-settings-pill${layout === "list" ? " is-active" : ""}`}
                      focusClassName="dwb-focused"
                      aria-pressed={layout === "list"}
                      onActivate={() => setView({ layout: "list" })}
                      onClick={() => setView({ layout: "list" })}
                    >
                      <FaList size={11} aria-hidden="true" />
                      <span>List</span>
                    </Focusable>
                  </Focusable>
                </div>

                <div className="dwb-settings-divider" />

                <div className={`dwb-settings-row${layout === "list" ? " is-muted" : ""}`}>
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">Cards per row</span>
                    <span className="dwb-settings-desc">
                      {layout === "list"
                        ? "Applies when Grid view is selected."
                        : `${draft.cardsPerRow} across · ${CARDS_PER_ROW_OPTIONS.find(o => o.data === draft.cardsPerRow)?.hint}`}
                    </span>
                  </div>
                  <Focusable flow-children="row" className="dwb-settings-seg-group">
                    {CARDS_PER_ROW_OPTIONS.map((opt) => {
                      const active = draft.cardsPerRow === opt.data;
                      const disabled = layout === "list";
                      return (
                        <Focusable
                          key={opt.data}
                          className={`dwb-settings-pill${active ? " is-active" : ""}${disabled ? " is-disabled" : ""}`}
                          focusClassName="dwb-focused"
                          aria-pressed={active}
                          aria-disabled={disabled}
                          onActivate={() => !disabled && commit({ cardsPerRow: opt.data })}
                          onClick={() => !disabled && commit({ cardsPerRow: opt.data })}
                        >
                          <span>{opt.label}</span>
                        </Focusable>
                      );
                    })}
                  </Focusable>
                </div>
              </section>

              <section className="dwb-settings-card">
                <div className="dwb-settings-card-head">
                  <span className="dwb-settings-kicker">
                    <FaEye size={10} aria-hidden="true" /> Card Information
                  </span>
                  <span className="dwb-settings-meta">{fieldsSummary}</span>
                </div>

                <div className="dwb-settings-row">
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">Detail preset</span>
                    <span className="dwb-settings-desc">Quickly fill card badges below, then customize freely.</span>
                  </div>
                  <Focusable flow-children="row" className="dwb-settings-seg-group">
                    {(Object.entries(PRESETS) as [keyof typeof PRESETS, CardField[]][]).map(([name, items]) => {
                      const active = matchedPreset === name;
                      return (
                        <Focusable
                          key={name}
                          className={`dwb-settings-pill${active ? " is-active" : ""}`}
                          focusClassName="dwb-focused"
                          aria-pressed={active}
                          onActivate={() => setView({ fields: items })}
                          onClick={() => setView({ fields: items })}
                        >
                          <span>{name}</span>
                        </Focusable>
                      );
                    })}
                  </Focusable>
                </div>

                <div className="dwb-settings-divider" />

                <div className="dwb-settings-row is-stacked">
                  <span className="dwb-settings-desc">Show on cards when available</span>
                  <div className="dwb-settings-field-grid">
                    {[0, 2, 4, 6].map((start) => (
                      <Focusable
                        key={start}
                        flow-children="row"
                        className="dwb-settings-field-row"
                        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                      >
                        {ALL_FIELDS.slice(start, start + 2).map((field) => {
                          const checked = selected.includes(field);
                          return (
                            <Focusable
                              key={field}
                              className={`dwb-settings-check${checked ? " is-active" : ""}`}
                              focusClassName="dwb-focused"
                              aria-pressed={checked}
                              onActivate={() => toggleField(field)}
                              onClick={() => toggleField(field)}
                            >
                              <span className="dwb-settings-check-box" aria-hidden="true">
                                {checked && <FaCheck size={10} />}
                              </span>
                              <span>{FIELD_LABELS[field]}</span>
                            </Focusable>
                          );
                        })}
                      </Focusable>
                    ))}
                  </div>
                </div>

                <div className="dwb-settings-divider" />

                <div className={`dwb-settings-row is-stacked${!playtimeEnabled ? " is-muted" : ""}`}>
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">
                      <FaClock size={11} style={{ marginRight: 6, color: "#66c0f4", verticalAlign: "-1px" }} aria-hidden="true" />
                      HowLongToBeat display
                    </span>
                    <span className="dwb-settings-desc">
                      {playtimeEnabled
                        ? "Choose which playtime metric appears on game cards."
                        : "Enable the Playtime card badge above to show HLTB estimates on cards."}
                    </span>
                  </div>
                  <Focusable flow-children="row" className="dwb-settings-seg-group">
                    {HLTB_OPTIONS.map((opt) => {
                      const active = draft.hltbDisplay === opt.data;
                      return (
                        <Focusable
                          key={opt.data}
                          className={`dwb-settings-pill${active ? " is-active" : ""}`}
                          focusClassName="dwb-focused"
                          aria-pressed={active}
                          onActivate={() => commit({ hltbDisplay: opt.data })}
                          onClick={() => commit({ hltbDisplay: opt.data })}
                        >
                          <span>{opt.label}</span>
                        </Focusable>
                      );
                    })}
                  </Focusable>
                </div>
              </section>
              <SettingsCard icon={<FaVideo size={10} aria-hidden="true" />} title="Game trailers" meta="This device">
                {playbackKeys.map((key, index) => <React.Fragment key={key}>
                  {index > 0 && <Divider />}
                  <ToggleRow
                    label={key === "autoplay" ? "Autoplay trailers" : "Trailer sound"}
                    desc={key === "autoplay" ? "Start the trailer when opening game details." : "The player’s speaker button also updates this setting."}
                    checked={playback[key]} onChange={value => setPlaybackPreference(key, value)} />
                </React.Fragment>)}
              </SettingsCard>
              </div>
              <CardPreview view={view} settings={draft} preset={matchedPreset ?? "Custom"} />
            </div>
          ) : (
            <>
              <section className="dwb-settings-card">
                <div className="dwb-settings-card-head">
                  <span className="dwb-settings-kicker">
                    <FaCog size={10} aria-hidden="true" /> Browsing Defaults
                  </span>
                </div>

                <Focusable flow-children="row" className="dwb-settings-row">
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">Default wishlist sort</span>
                    <span className="dwb-settings-desc">Initial sort order whenever Wishlist opens.</span>
                  </div>
                  <div className="dwb-settings-dropdown">
                    <Dropdown
                      rgOptions={DEFAULT_SORT_OPTIONS}
                      selectedOption={draft.defaultSort}
                      onChange={(option) =>
                        commit({ defaultSort: option.data })
                      }
                    />
                  </div>
                </Focusable>
              </section>

              <section className="dwb-settings-card">
                <div className="dwb-settings-card-head">
                  <span className="dwb-settings-kicker">
                    <FaBell size={10} aria-hidden="true" /> New Deals
                  </span>
                </div>

                <div className="dwb-settings-row is-stacked">
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">Show in New Deals</span>
                    <span className="dwb-settings-desc">
                      Choose Great deals for all-time lows, prices within 15% of the low and deep discounts when history is missing.
                    </span>
                  </div>
                  <Focusable
                    flow-children="row"
                    className="dwb-settings-seg-group"
                    role="group"
                    aria-label="Show in New Deals"
                  >
                    {NEW_DEALS_FILTER_OPTIONS.map((opt) => {
                      const active = (draft.newDealsFilter ?? "near_low") === opt.data;
                      return (
                        <Focusable
                          key={opt.data}
                          className={`dwb-settings-pill${active ? " is-active" : ""}`}
                          focusClassName="dwb-focused"
                          aria-pressed={active}
                          onActivate={() => commit({ newDealsFilter: opt.data })}
                          onClick={() => commit({ newDealsFilter: opt.data })}
                        >
                          <span>{opt.label}</span>
                        </Focusable>
                      );
                    })}
                  </Focusable>
                </div>

                <div className="dwb-settings-divider" />

                <div className="dwb-settings-row is-stacked">
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">Deal notifications</span>
                    <span className="dwb-settings-desc">
                      Check at startup, after wake and every 30 minutes while Decky is running. This can differ from your New Deals filter.
                    </span>
                  </div>
                  <Focusable
                    flow-children="row"
                    className="dwb-settings-seg-group"
                    role="group"
                    aria-label="Deal notifications"
                  >
                    {NEW_DEALS_NOTIFY_OPTIONS.map((opt) => {
                      const active = (draft.newDealsNotify ?? "off") === opt.data;
                      return (
                        <Focusable
                          key={opt.data}
                          className={`dwb-settings-pill${active ? " is-active" : ""}`}
                          focusClassName="dwb-focused"
                          aria-pressed={active}
                          onActivate={() => commit({ newDealsNotify: opt.data })}
                          onClick={() => commit({ newDealsNotify: opt.data })}
                        >
                          <span>{opt.label}</span>
                        </Focusable>
                      );
                    })}
                  </Focusable>
                </div>
              </section>

              <section className="dwb-settings-card">
                <div className="dwb-settings-card-head">
                  <span className="dwb-settings-kicker">
                    <FaClock size={10} aria-hidden="true" /> Metadata &amp; Fetching
                  </span>
                </div>

                <Focusable
                  className={`dwb-settings-toggle-row${draft.autoFetchHltb ? " is-active" : ""}`}
                  focusClassName="dwb-focused"
                  aria-pressed={draft.autoFetchHltb}
                  onActivate={() =>
                    commit({ autoFetchHltb: !draft.autoFetchHltb })
                  }
                  onClick={() =>
                    commit({ autoFetchHltb: !draft.autoFetchHltb })
                  }
                >
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">Auto-fetch HLTB times</span>
                    <span className="dwb-settings-desc">
                      Fetch HowLongToBeat durations automatically in the background while browsing.
                    </span>
                  </div>
                  <span className="dwb-settings-switch" aria-hidden="true">
                    <span className="dwb-settings-switch-text">{draft.autoFetchHltb ? "ON" : "OFF"}</span>
                    <span className="dwb-settings-switch-track">
                      <span className="dwb-settings-switch-thumb" />
                    </span>
                  </span>
                </Focusable>
              </section>

              <section className="dwb-settings-card">
                <div className="dwb-settings-card-head">
                  <span className="dwb-settings-kicker">
                    <FaGlobe size={10} aria-hidden="true" /> Deals &amp; Store Region
                  </span>
                </div>

                <div className="dwb-settings-row is-stacked">
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">DRM platform</span>
                    <span className="dwb-settings-desc">
                      Filter third-party IsThereAnyDeal offers by store key type.
                    </span>
                  </div>
                  <Focusable flow-children="row" className="dwb-settings-seg-group">
                    {ITAD_DRM_OPTIONS.map((opt) => {
                      const active = draft.itadDrmFilter === opt.data;
                      return (
                        <Focusable
                          key={opt.data}
                          className={`dwb-settings-pill${active ? " is-active" : ""}`}
                          focusClassName="dwb-focused"
                          aria-pressed={active}
                          onActivate={() => commit({ itadDrmFilter: opt.data })}
                          onClick={() => commit({ itadDrmFilter: opt.data })}
                        >
                          <span>{opt.label}</span>
                        </Focusable>
                      );
                    })}
                  </Focusable>
                </div>

                <div className="dwb-settings-divider" />

                <Focusable flow-children="row" className="dwb-settings-row">
                  <div className="dwb-settings-label-col">
                    <span className="dwb-settings-label">Store country</span>
                    <span className="dwb-settings-desc">Sets regional pricing and currency across tabs.</span>
                  </div>
                  <div className="dwb-settings-dropdown">
                    <Dropdown
                      rgOptions={COUNTRY_OPTIONS}
                      selectedOption={draft.country}
                      onChange={(option) =>
                        commit({ country: option.data })
                      }
                    />
                  </div>
                </Focusable>
              </section>

              <div className="dwb-settings-note">
                Open Services &amp; data for stores, connected accounts and backups.
              </div>
            </>
          )}

          {status === "error" && (
            <div className="dwb-settings-error" role="alert">
              Couldn&rsquo;t save settings. Check that Decky is running, then try again.
            </div>
          )}
        </DialogBody>

        <DialogFooter className="dwb-settings-footer">
          <Focusable flow-children="row" className="dwb-settings-footer-bar">
            <span className="dwb-settings-summary" role="status">{footerSummary}</span>
            <Focusable flow-children="row" className="dwb-settings-footer-actions">
              <DialogButtonPrimary onClick={close}>Done</DialogButtonPrimary>
            </Focusable>
          </Focusable>
        </DialogFooter>
      </Focusable>
    </ModalRoot>
  );
}
