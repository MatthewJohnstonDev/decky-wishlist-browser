import React, { useState } from "react";
import { DialogBody, DialogButton, DialogFooter, DialogHeader, Focusable, ModalRoot } from "@decky/ui";
import { FaCheck, FaList, FaThLarge } from "react-icons/fa";
import type { CardField, CardView } from "./types";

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
  Standard: ["reviews", "playtime", "family", "low"],
  Detailed: fields,
};
export const DEFAULT_VIEW: CardView = { layout: "grid", fields: presets.Standard };

interface Props {
  initial: CardView;
  onSave: (view: CardView) => Promise<void>;
  closeModal?: () => void;
}

export function ViewModal({ initial, onSave, closeModal }: Props) {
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
      await onSave({ layout, fields: selected });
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
  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <DialogHeader>Display settings</DialogHeader>
      <DialogBody>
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
        <div style={{ fontSize: 13 }}>Calendar dates always appear. Playtime uses your Decky settings.</div>
        {error && <div role="alert">Couldn’t save this view. Please try again.</div>}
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
