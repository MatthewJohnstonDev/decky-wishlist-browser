import React, { useState } from "react";
import { DialogBody, DialogButton, DialogFooter, DialogHeader, Dropdown, Focusable, ModalRoot } from "@decky/ui";
import { FaCheck, FaList, FaThLarge } from "react-icons/fa";
import { DEFAULT_VIEW, type CardField, type CardView, type WishlistSettings, type SortMode, type HltbDisplayMode, type ItadDrmFilter } from "./types";

const DEFAULT_SORT_OPTIONS: { data: SortMode; label: string }[] = [
  { data: "discount", label: "Biggest Discount" },
  { data: "savings", label: "Biggest Savings (Amount Off)" },
  { data: "priority", label: "Wishlist Priority" },
  { data: "price_asc", label: "Price (Low → High)" },
  { data: "best_buys", label: "Best Buys" },
  { data: "ending_soon", label: "Ending Soon" },
  { data: "deal_score", label: "Best vs Historical Low" },
  { data: "reviews", label: "Highest Rated" },
  { data: "metacritic", label: "Highest Metacritic" },
  { data: "hltb_asc", label: "Shortest to Beat (HLTB)" },
  { data: "release_date", label: "Release Date (Newest)" },
  { data: "release_date_asc", label: "Release Date (Oldest)" },
  { data: "date_added", label: "Recently Added" },
];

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

const ITAD_DRM_OPTIONS: { data: ItadDrmFilter; label: string }[] = [
  { data: "all", label: "All Platforms / DRM" },
  { data: "steam", label: "Steam Keys Only" },
  { data: "steam_gog", label: "Steam & GOG / DRM-Free" },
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

const labels: Record<CardField, string> = {
  reviews: "Steam reviews",
  playtime: "Playtime",
  family: "Steam Family",
  low: "Historical low",
  release: "Release date",
  metacritic: "Metacritic",
  controller: "Controller support",
};
const fields = Object.keys(labels) as CardField[];
const presets: Record<string, CardField[]> = {
  Compact: [],
  Standard: DEFAULT_VIEW.fields,
  Detailed: fields,
};

interface Props {
  initial: CardView;
  settings: WishlistSettings;
  onSave: (changes: Partial<WishlistSettings>) => Promise<void>;
  closeModal?: () => void;
}

export function ViewModal({ initial, settings, onSave, closeModal }: Props) {
  const [general, setGeneral] = useState(false);
  const [changes, setChanges] = useState<Partial<WishlistSettings>>({});
  const draft = { ...settings, ...changes };
  const [layout, setLayout] = useState(initial.layout);
  const [selected, setSelected] = useState(initial.fields);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const toggle = (field: CardField) => setSelected(prev =>
    prev.includes(field) ? prev.filter(item => item !== field) : [...prev, field]
  );
  const save = async () => {
    setSaving(true);
    try {
      await onSave({ ...changes, cardView: { layout, fields: selected } });
      closeModal?.();
    } catch {
      setError(true);
      setSaving(false);
    }
  };
  const choice = (label: string, checked: boolean, select: () => void, icon?: React.ReactNode) => (
    <DialogButton key={label} onClick={select} disabled={saving} aria-pressed={checked}
      style={{ flex: 1, minWidth: 0, padding: "8px 4px", fontSize: 14 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        {icon}
        {label}
        <FaCheck size={12} aria-hidden="true" style={{ visibility: checked ? "visible" : "hidden" }} />
      </span>
    </DialogButton>
  );
  const row = { display: "flex", gap: 8, marginBottom: 8 };
  const setting = (label: string, key: keyof WishlistSettings, options: { data: string | number; label: string }[]) => (
    <Focusable flow-children="row" style={{ ...row, alignItems: "center" }}>
      <span style={{ flex: "0 0 36%", fontSize: 14 }}>{label}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <Dropdown rgOptions={options} selectedOption={draft[key]} disabled={saving}
          onChange={option => setChanges(previous => ({ ...previous, [key]: option.data }))} />
      </div>
    </Focusable>
  );
  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <DialogHeader>Settings</DialogHeader>
      <DialogBody>
        <Focusable flow-children="row" style={row}>
          {choice("Cards", !general, () => setGeneral(false))}
          {choice("Browsing", general, () => setGeneral(true))}
        </Focusable>
        {general ? <>
          {setting("Default wishlist sort", "defaultSort", DEFAULT_SORT_OPTIONS)}
          {setting("HLTB display", "hltbDisplay", HLTB_OPTIONS)}
          <Focusable flow-children="row" style={row}>
            {choice("Auto-fetch HLTB times", draft.autoFetchHltb,
              () => setChanges(prev => ({ ...prev, autoFetchHltb: !draft.autoFetchHltb })))}
          </Focusable>
          {setting("DRM platform", "itadDrmFilter", ITAD_DRM_OPTIONS)}
          {setting("Store country", "country", COUNTRY_OPTIONS)}
        </> : <>
        <Focusable flow-children="row" style={row}>
          {choice("Grid", layout === "grid", () => setLayout("grid"), <FaThLarge />)}
          {choice("List", layout === "list", () => setLayout("list"), <FaList />)}
        </Focusable>
        <Focusable flow-children="row" style={row}>
          {Object.entries(presets).map(([name, items]) => choice(name,
            items.length === selected.length && items.every(item => selected.includes(item)),
            () => setSelected(items)))}
        </Focusable>
        <div style={{ margin: "16px 0 8px", fontSize: 14 }}>Show on cards when available</div>
        {[0, 2, 4, 6].map(start => (
          <Focusable flow-children="row" key={start} style={row}>
            {fields.slice(start, start + 2).map(field =>
              choice(labels[field], selected.includes(field), () => toggle(field)))}
          </Focusable>
        ))}
        {setting("Cards per row", "cardsPerRow", CARDS_PER_ROW_OPTIONS)}
        </>}
        {error && <div role="alert">Couldn’t save settings. Please try again.</div>}
      </DialogBody>
      <DialogFooter>
        <Focusable flow-children="row" style={{ ...row, width: "100%" }}>
          <DialogButton onClick={closeModal}>Cancel</DialogButton>
          <DialogButton disabled={saving} onClick={save}>{saving ? "Saving…" : "Apply"}</DialogButton>
        </Focusable>
      </DialogFooter>
    </ModalRoot>
  );
}
