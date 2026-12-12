import React, { useState } from "react";
import { DialogBody, DialogButton, DialogHeader, Focusable, ModalRoot, TextField } from "@decky/ui";
import { FaCheck, FaFolder, FaPlus } from "react-icons/fa";
import { removeItem, smartPresets, toggleMembership } from "./collections";
import type { Named, Organizer, Selection } from "./collections";
import type { WishlistGame } from "./types";
import { createResetFilters } from "./uiStateCache";
import { getActiveFilterTags } from "./utils";

interface Props {
  initial: Organizer;
  current: Selection;
  country: string;
  itad: boolean;
  game?: WishlistGame;
  games: WishlistGame[];
  sortLabels: { data: string; label: string }[];
  onSave: (data: Organizer) => void;
  onApply: (selection: Selection) => void;
  closeModal?: () => void;
}

const row = { display: "flex", gap: 8, alignItems: "center" };
const button = { flexShrink: 0, minWidth: 0, padding: "8px 12px", fontSize: 15, whiteSpace: "normal", overflowWrap: "anywhere", textAlign: "left" } as const;
const section = { color: "#b8c9d6", fontSize: 14, marginTop: 8 };
const caption = { display: "block", fontSize: 12, lineHeight: 1.4, opacity: 0.85, whiteSpace: "normal" } as const;

export function CollectionsModal({ initial, current, country, itad, game, games, sortLabels,
  onSave, onApply, closeModal }: Props) {
  const [data, setData] = useState(initial);
  const [edit, setEdit] = useState<{ kind: "group" | "preset"; item?: Named }>();
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const wishlist = current.mode === "wishlist";
  const presets = data.presets.filter(p => p.mode === current.mode);
  const ids = new Set(games.map(g => g.appId));
  const apply = (selection: Selection) => {
    onApply(selection);
    closeModal?.();
  };
  const save = (next: Organizer) => {
    try {
      onSave(next);
      setData(next);
      setEdit(undefined);
      setError("");
      setConfirm(false);
    } catch {
      setError("Couldn't save on this device. Check that local storage is available.");
    }
  };
  const start = (kind: "group" | "preset", item?: Named) => {
    setError("");
    setName(item?.name ?? "");
    setEdit({ kind, item });
  };
  const cancel = () => {
    setConfirm(false);
    setError("");
    setEdit(undefined);
  };
  const submit = (replace = false) => {
    if (!edit) return;
    const { item, kind } = edit;
    const title = name.trim();
    if (!title || title.length > 40) return setError("Use a name between 1 and 40 characters.");
    const existing = kind === "group" ? data.groups : presets;
    if (existing.some(other => other.id !== item?.id && other.name.toLowerCase() === title.toLowerCase())) {
      return setError("That name is already in use.");
    }
    const named = { name: title, id: item?.id ?? crypto.getRandomValues(new Uint32Array(4)).join("-") };
    if (kind === "group") {
      save({ ...data, groups: item
        ? data.groups.map(g => g.id === item.id ? { ...g, ...named } : g)
        : [...data.groups, { ...named, appIds: game ? [game.appId] : [] }] });
    } else {
      save({ ...data, presets: item
        ? data.presets.map(p => p.id === item.id ? { ...(replace ? current : p), ...named } : p)
        : [...data.presets, { ...current, ...named }] });
    }
  };
  const describe = (s: Selection) => [
    data.groups.find(g => g.id === s.filters.collectionId)?.name,
    s.filters.searchQuery && `“${s.filters.searchQuery}”`,
    ...getActiveFilterTags(s.filters, {
      mode: s.mode, country, includeFamilyGames: s.mode === "hot_deals" && s.includeFamily,
    }).map(t => t.label),
    sortLabels.find(o => o.data === s.sort)?.label,
  ].filter(Boolean).join(" · ");
  const editButton = (kind: "group" | "preset", item: Named) => (
    <DialogButton style={{ width: "auto", minWidth: 70, padding: 8 }} onClick={() => start(kind, item)}>Edit</DialogButton>
  );
  const kind = edit?.kind === "group" ? "collection" : "preset";
  return (
    <ModalRoot closeModal={closeModal} onCancel={edit ? cancel : closeModal}>
      <DialogHeader>{edit ? (edit.item ? "Edit " : "New ") + kind :
        game ? "Manage collections" : wishlist ? "Collections & presets" : "Discover presets"}</DialogHeader>
      <DialogBody>
        <Focusable flow-children="column" style={{ display: "flex", flexDirection: "column", gap: 8,
          maxHeight: "62vh", overflowY: "auto", padding: 6 }}>
          {error && <div role="alert">{error}</div>}
          {edit ? confirm && edit.item ? (
            <>
              <div>Delete “{edit.item.name}”? This only removes the local {kind}.</div>
              {edit.kind === "group" && <div>Presets using it will search your full wishlist.</div>}
              <DialogButton onClick={() => setConfirm(false)}>Keep {kind}</DialogButton>
              <DialogButton onClick={() => save(removeItem(data, edit.item!.id))}>Delete {kind}</DialogButton>
            </>
          ) : (
            <>
              <TextField label="Name" value={name} focusOnMount bShowClearAction
                onChange={event => setName(event.target.value)} />
              {edit.kind === "preset" && <div style={section}>Current selection · {describe(current)}</div>}
              <DialogButton onClick={() => submit()}>{edit.item ? "Rename" : game ? "Create and add game" : "Save"}</DialogButton>
              {edit.item && edit.kind === "preset" &&
                <DialogButton onClick={() => submit(true)}>Replace with current selection</DialogButton>}
              {edit.item && <DialogButton onClick={() => setConfirm(true)}>Delete…</DialogButton>}
              <DialogButton onClick={cancel}>Cancel</DialogButton>
            </>
          ) : (
            <>
              {game && <div>{game.name}</div>}
              <Focusable flow-children="row" style={row}>
                {wishlist && <DialogButton style={{ ...button, flex: 1 }} onClick={() => start("group")}><FaPlus /> New collection</DialogButton>}
                {!game && <DialogButton style={{ ...button, flex: 1 }} onClick={() => start("preset")}><FaPlus /> Save current preset</DialogButton>}
              </Focusable>
              {wishlist && <div style={section}>{game ? "Select a collection to add or remove this game." :
                "My collections · Use Game actions on a wishlist card to add games."}</div>}
              {wishlist && data.groups.map(group => (
                <Focusable flow-children="row" style={row} key={group.id}>
                  <DialogButton style={{ ...button, flex: 1 }} onClick={() => {
                    if (game) save({ ...data, groups: data.groups.map(g =>
                      g.id === group.id ? toggleMembership(g, game.appId) : g) });
                    else apply({ ...current, filters: { ...createResetFilters(), collectionId: group.id } });
                  }}>
                    {(game ? group.appIds.includes(game.appId) : current.filters.collectionId === group.id)
                      ? <FaCheck /> : <FaFolder />} {group.name} ({group.appIds.filter(id => ids.has(id)).length})
                  </DialogButton>
                  {!game && editButton("group", group)}
                </Focusable>
              ))}
              {!game && presets.length > 0 && <div style={section}>Saved presets</div>}
              {!game && presets.map(p => (
                <Focusable flow-children="row" key={p.id} style={row}>
                  <DialogButton style={{ ...button, flex: 1 }} onClick={() => apply(p)}>
                    {p.name}<span style={caption}>{describe(p)}</span>
                  </DialogButton>
                  {editButton("preset", p)}
                </Focusable>
              ))}
              {!game && <div style={section}>Smart presets</div>}
              {!game && smartPresets(current, createResetFilters(), itad).map(p => (
                <DialogButton key={p.name} style={{ ...button, width: "100%" }} onClick={() => apply(p)}>
                  {p.name}<span style={caption}>{describe(p)}</span>
                </DialogButton>
              ))}
              <DialogButton onClick={closeModal}>Done</DialogButton>
            </>
          )}
        </Focusable>
      </DialogBody>
    </ModalRoot>
  );
}
