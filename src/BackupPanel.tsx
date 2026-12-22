import React, { useEffect, useState } from "react";
import { call } from "@decky/api";
import { DialogBody, DialogButton, DialogHeader, Focusable, ModalRoot } from "@decky/ui";
import { FaExclamationTriangle } from "react-icons/fa";
import { detectCurrentSteamId } from "./steamClient";
import { readOrganizer, storageKey } from "./collections";
import { readDocument } from "./userData";
import { clearWishlistUiCache } from "./uiStateCache";

interface List { weekly: boolean; files: string[]; directory: string }
interface Preview { digest: string; name: string; collections: number; presets: number; ratings: number; hidden: number }

const choice = { width: "auto", minWidth: 150 } as const;

export function BackupPanel({ onRestore, closeModal }: { onRestore: () => Promise<void>; closeModal?: () => void }) {
  const [account] = useState(detectCurrentSteamId);
  const [list, setList] = useState<List>();
  const [preview, review] = useState<Preview>();
  const [confirming, confirmReplace] = useState(false);
  const [message, show] = useState("");
  const [busy, working] = useState(false);
  async function run(action: string, name = "") {
    confirmReplace(false);
    working(true);
    show("");
    try {
      if (!account || account !== detectCurrentSteamId()) throw new Error();
      await readDocument(account, "organizer", () => readOrganizer(storageKey(account), true));
      if (account !== detectCurrentSteamId()) throw new Error();
      const rpc = <T,>(op: string) => call<[string, string, string, string], T>(
        "backups", account, op, name || preview?.name || "", preview?.digest || "");
      if (action === "preview") review(await rpc<Preview>(action));
      else {
        if (action !== "list") await rpc(action);
        if (action === "replace" || action === "merge") {
          review(undefined);
          clearWishlistUiCache();
          await onRestore();
          show("Restored. Reopen the browser to use these changes.");
        } else if (action === "create") show("Backup saved.");
        setList(await rpc<List>("list"));
      }
    } catch { show("Couldn’t complete the operation. Check the Steam account, file version and Downloads folder."); }
    finally { working(false); }
  }
  useEffect(() => { void run("list"); }, []);
  return <ModalRoot closeModal={closeModal} onCancel={confirming ? () => confirmReplace(false) : closeModal}>
    <DialogHeader>Backup & restore</DialogHeader>
    <DialogBody><Focusable flow-children="column" style={{ display: "grid", gap: 10, maxHeight: "65vh", overflowY: "auto" }}>
      {message && <span>{message}</span>}
      {preview ? <>
        <strong>{preview.name}</strong>
        <span>{preview.collections} collections · {preview.presets} presets · {preview.ratings} ratings · {preview.hidden} hidden</span>
        {confirming ? <Focusable key="confirmation" flow-children="column" style={{ display: "grid", gap: 10 }}>
          <div role="alert" style={{ display: "grid", gap: 8, padding: 16, borderRadius: 8, lineHeight: 1.45,
            background: "#e5737326", border: "1px solid #e5737380", color: "#ffe9e6" }}>
            <strong style={{ fontSize: "1.15em" }}>Replace current data?</strong>
            <span>This overwrites your saved lists, feedback and browser preferences on this Deck.
              Your Steam wishlist and IsThereAnyDeal key stay unchanged.</span>
          </div>
          <Focusable flow-children="row" style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
            <DialogButton style={choice} preferredFocus onClick={() => confirmReplace(false)}>Cancel</DialogButton>
            <DialogButton style={choice} disabled={busy} onClick={() => void run("replace")}>
              <FaExclamationTriangle color="#e57373" aria-hidden="true" />{" "}Replace data
            </DialogButton>
          </Focusable>
        </Focusable> : <>
          <span>Merge keeps existing preferences and combines collections. Replace overwrites saved lists, feedback and browser preferences on this Deck. Neither changes Steam or ITAD.</span>
          <DialogButton disabled={busy} onClick={() => review(undefined)}>Back</DialogButton>
          <DialogButton disabled={busy} onClick={() => void run("merge")}>Merge with current data</DialogButton>
          <DialogButton disabled={busy} onClick={() => confirmReplace(true)}>Replace current data</DialogButton>
        </>}
      </> : <>
        <small>Steam {account} · Copy backup files to or from {list?.directory}. API keys, account links, prices and change history stay on this device.</small>
        <DialogButton disabled={busy} onClick={() => void run("create")}>Create backup</DialogButton>
        <DialogButton disabled={busy} onClick={() => void run("toggle")}>Weekly on browser open · {list?.weekly ? "On" : "Off"} · Keep 5</DialogButton>
        <DialogButton disabled={busy} onClick={() => void run("list")}>Refresh files</DialogButton>
        {list?.files.map(name => <DialogButton key={name} disabled={busy} style={{ fontSize: 14, whiteSpace: "normal" }}
          onClick={() => void run("preview", name)}>{name}<br />{new Date(Number(name.split("-").pop()?.split(".")[0])).toLocaleString()}</DialogButton>)}
      </>}
    </Focusable></DialogBody>
  </ModalRoot>;
}
