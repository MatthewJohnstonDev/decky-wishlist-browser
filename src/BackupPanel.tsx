import React, { useEffect, useState } from "react";
import { call } from "@decky/api";
import { DialogBody, DialogButton, DialogHeader, Focusable, ModalRoot } from "@decky/ui";
import { detectCurrentSteamId } from "./steamClient";
import { readOrganizer, storageKey } from "./collections";
import { readDocument } from "./userData";
import { clearWishlistUiCache } from "./uiStateCache";

interface List { weekly: boolean; files: string[]; directory: string }
interface Preview { digest: string; name: string; collections: number; presets: number; ratings: number; hidden: number }

export function BackupPanel({ onRestore, closeModal }: { onRestore: () => Promise<void>; closeModal?: () => void }) {
  const [account] = useState(detectCurrentSteamId);
  const [list, setList] = useState<List>();
  const [preview, review] = useState<Preview>();
  const [message, show] = useState("");
  const [busy, working] = useState(false);
  async function run(action: string, name = "") {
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
  return <ModalRoot closeModal={closeModal} onCancel={closeModal}>
    <DialogHeader>Backup & restore</DialogHeader>
    <DialogBody><Focusable flow-children="column" style={{ display: "grid", gap: 10, maxHeight: "65vh", overflowY: "auto" }}>
      {message && <span>{message}</span>}
      {preview ? <>
        <strong>{preview.name}</strong>
        <span>{preview.collections} collections · {preview.presets} presets · {preview.ratings} ratings · {preview.hidden} hidden</span>
        <span>Merge keeps existing preferences and combines collections. Replace overwrites saved lists, feedback and browser preferences on this Deck. Neither changes Steam or ITAD.</span>
        <DialogButton disabled={busy} onClick={() => review(undefined)}>Back</DialogButton>
        <DialogButton disabled={busy} onClick={() => void run("merge")}>Merge with current data</DialogButton>
        <DialogButton disabled={busy} onClick={() => void run("replace")}>Replace current data</DialogButton>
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
