import React, { useEffect, useState } from "react";
import { call, toaster } from "@decky/api";
import { DialogBody, DialogButton, DialogHeader, Focusable, ModalRoot, showModal, TextField } from "@decky/ui";
import { detectCurrentSteamId, openWebUrl, addAppToSteamWishlist, ownedSteamIds } from "./steamClient";
import type { WishlistGame } from "./types";

interface Entry { id: string; title: string; slug: string; apps: number[] }
interface Response {
  url?: string; linked?: boolean; pending?: boolean; failed?: boolean; auto?: boolean; unlinked?: boolean;
  items?: Entry[]; matches?: Record<number, string | null>; error?: string; saved?: boolean;
}
async function rpc(account: string, action: string, values: (string | number)[] = []) {
  const check = () => {
    if (!account || account !== detectCurrentSteamId()) throw new Error("Reopen under your Steam account.");
  };
  check();
  const result = await call<[string, string, (string | number)[]], Response>("waitlist", account, action, values);
  check();
  if (result.error || result.unlinked) throw new Error(result.error || "Connect your ITAD Waitlist in Settings → Services & data.");
  return result;
}
export function autoPush(account: string, id: number) {
  void rpc(account, "auto", [id]).catch(() =>
    toaster.toast({ title: "ITAD Waitlist", body: "Couldn’t check automatic export. Review differences." }));
}

const body = { display: "grid", gap: 8, maxHeight: "65vh", overflowY: "auto" } as const;
const button = { textAlign: "left", whiteSpace: "normal", minWidth: 0, fontSize: 15, padding: "9px 12px" } as const;

export function WaitlistLink({ closeModal }: { closeModal?: () => void }) {
  const [account] = useState(detectCurrentSteamId);
  const [status, set] = useState<Response>({});
  const [client, id] = useState("");
  const [secret, password] = useState("");
  const [message, show] = useState("");
  async function run(action = "status") {
    try {
      const res = await rpc(account, action, action === "link" ? [client, secret] : []);
      if (res.url) { password(""); openWebUrl(res.url); }
      set(action === "status" ? res : await rpc(account, "status"));
      show("");
    } catch (e) { show(String(e)); }
  }
  useEffect(() => { void run(); }, []);
  useEffect(() => {
    if (!status.pending) return;
    const timer = setInterval(() => void run(), 2000);
    return () => clearInterval(timer);
  }, [status.pending]);
  return <ModalRoot closeModal={closeModal} onCancel={closeModal}>
    <DialogHeader>ITAD Waitlist</DialogHeader>
    <DialogBody><Focusable flow-children="column" style={body}>
      {message}
      {status.linked ? <>
        <span>Connected for Steam account {account}. Review both lists in Wishlist → ITAD Waitlist.</span>
        <DialogButton style={button} onClick={() => void run("toggle")}>Copy new Steam additions from this plugin to ITAD · {status.auto ? "On" : "Off"}</DialogButton>
        <DialogButton onClick={() => void run("unlink")}>Disconnect on this Deck</DialogButton>
      </> : status.pending ? <>
        <span>Finish authorization in the browser on this Deck within five minutes.</span>
        <DialogButton onClick={() => void run("unlink")}>Cancel authorization</DialogButton>
      </> : <>
        {status.failed && <span>Authorization failed or expired. Check the registered callback and try again.</span>}
        <span>Use your ITAD app’s OAuth credentials. Set its redirect URL to http://127.0.0.1:34827/callback</span>
        <DialogButton onClick={() => openWebUrl("https://isthereanydeal.com/dev/app/")}>Open ITAD apps</DialogButton>
        <TextField label="OAuth client ID" value={client} onChange={e => id(e.target.value)} />
        <TextField bIsPassword label="Client secret (if required)" value={secret} onChange={e => password(e.target.value)} />
        <DialogButton disabled={!client.trim()} onClick={() => void run("link")}>Authorize Waitlist access</DialogButton>
      </>}
    </Focusable></DialogBody>
  </ModalRoot>;
}

export function openWaitlistGame(game: WishlistGame, onAdd?: (game: WishlistGame) => void) {
  showModal(<Waitlist games={[game]} single={game} onAdd={onAdd} />);
}

type Row = { name: string; app?: number; entry?: Entry; steam: boolean; exportable?: boolean };
type Props = { games: WishlistGame[]; readOnly?: boolean; single?: WishlistGame; refresh?: () => void;
  onAdd?: (g: WishlistGame) => void; closeModal?: () => void };
const sources = ["All", "Steam", "ITAD", "Both", "Steam only", "ITAD only"] as const;
export function Waitlist({ games, single, onAdd, readOnly, closeModal, refresh }: Props) {
  const [account] = useState(detectCurrentSteamId);
  const [connected, linked] = useState(false);
  const [rows, display] = useState<Row[]>([]);
  const [source, filter] = useState(0);
  const [message, show] = useState("");
  const [busy, loading] = useState(true);
  const [limit, more] = useState(40);
  const [owned] = useState(ownedSteamIds);
  const [review, confirm] = useState<{ action: string; selection: Row[] }>();
  const [changed, mark] = useState(new Set<number>());
  const [query, search] = useState("");
  const leave = () => closeModal?.();
  async function load() {
    try {
      const { items = [], matches = {} } = await rpc(account, "list", games.map(g => g.appId));
      const index = new Map(items.map(row => [row.id, row]));
      const matched = new Set<string>();
      const steamIds = new Set(games.map(g => g.appId));
      const all: Row[] = games.map(g => {
        const id = matches[g.appId] || g.itadId;
        const entry = id ? index.get(id) : undefined;
        if (entry) matched.add(entry.id);
        return { name: g.name, app: g.appId, steam: !single || !onAdd, entry, exportable: !!matches[g.appId] };
      });
      if (!single) for (const entry of items) if (!matched.has(entry.id) && !entry.apps.some(id => steamIds.has(id)))
        all.push({ name: entry.title, entry, steam: false, app: entry.apps.length === 1 ? entry.apps[0] : undefined });
      display(all);
      linked(true);
    } catch (e) { show(String(e)); }
    finally { loading(false); }
  }
  useEffect(() => { void load(); }, []);
  const visible = rows.filter(row => {
    const steam = row.steam || !!row.app && changed.has(row.app);
    return [true, steam, row.entry, steam && row.entry, steam && !row.entry, !steam && row.entry][source] &&
      row.name.toLowerCase().includes(query.trim().toLowerCase());
  });
  const imports = visible.filter(r => r.app && !r.steam && r.entry && !owned.has(r.app) && !changed.has(r.app));
  const exports = visible.filter(r => r.exportable && !r.entry);
  async function apply() {
    if (!review || busy || readOnly) return;
    const { action, selection } = review;
    loading(true);
    confirm(undefined);
    try {
      if (action === "import") {
        const successes = new Set(changed);
        for (const row of selection) {
          if (account !== detectCurrentSteamId()) break;
          const result = await addAppToSteamWishlist(row.app!).catch(() => null);
          if (result?.synced) successes.add(row.app!);
          show("Added " + (successes.size - changed.size) + " of " + selection.length + " to Steam");
        }
        mark(successes);
        if (successes.size > changed.size) refresh?.();
      } else {
        await rpc(account, action === "both" ? "add" : action, selection.map(r => r.app!));
        if (action === "both" && single && onAdd) {
          closeModal?.();
          onAdd(single);
          return;
        }
        show("ITAD Waitlist updated");
        await load();
      }
    } catch (e) { show(String(e)); }
    finally { loading(false); }
  }
  const text = (action: string) => action === "import" ? "Add to Steam" : action === "remove" ? "Remove from ITAD" :
    action === "both" ? "Add to both" : "Add to ITAD";
  const pick = (action: string, selection: Row[]) => <DialogButton style={button} disabled={busy || readOnly}
    onClick={() => confirm({ action, selection })}>{text(action)} · {selection.length}</DialogButton>;
  return <ModalRoot closeModal={leave} onCancel={review ? () => confirm(undefined) : leave}>
    <DialogHeader>{single?.name || "Steam & ITAD Waitlist"}</DialogHeader>
    <DialogBody><Focusable flow-children="column" style={body}>
      {message && <span>{message}</span>}
      {busy ? <span>Working…</span> : review ? <>
        <strong>{text(review.action)} · {review.selection.length} games</strong>
        <DialogButton onClick={() => confirm(undefined)}>Back</DialogButton>
        <DialogButton onClick={() => void apply()}>Confirm {text(review.action).toLowerCase()}</DialogButton>
        {review.selection.map((r, i) => <DialogButton key={i} style={button} onClick={() => {
          const selection = review.selection.filter(other => other !== r);
          confirm(selection.length ? { ...review, selection } : undefined);
        }}>✓ {r.name} · Steam #{r.app} · Deselect</DialogButton>)}
      </> : !connected ? <>
        <DialogButton onClick={() => showModal(<WaitlistLink />)}>Connect ITAD Waitlist</DialogButton>
        <DialogButton onClick={() => { loading(true); show(""); void load(); }}>Retry</DialogButton>
      </> : <>
        {!single && <>
          <DialogButton onClick={() => { filter((source + 1) % sources.length); more(40); }}>Source · {sources[source]} ({visible.length})</DialogButton>
          <TextField placeholder="Filter by title" value={query} onChange={e => search(e.target.value)} />
          {!!imports.length && pick("import", imports)}
          {!!exports.length && pick("add", exports)}
          <small>Bulk actions include all filtered matches with a unique mapping. Owned Steam games are skipped on import. Select a game to review one addition.</small>
        </>}
        {visible.slice(0, limit).map((row, i) => {
          const canImport = imports.includes(row);
          const canExport = exports.includes(row);
          const entry = row.entry;
          const label = [row.steam || changed.has(row.app!) ? "Steam" : "", entry ? "ITAD" : "",
            owned.has(row.app!) && "Owned", !row.app || !entry && !canExport ? "No unique match" : ""].filter(Boolean).join(" · ");
          return <React.Fragment key={i}>
            {single ? <>
              <span>{label}</span>
              {canExport && pick("add", [row])}
              {canExport && onAdd && pick("both", [row])}
              {entry && pick("remove", [row])}
            </> : <DialogButton style={button} onClick={() => {
              if (canExport || canImport) confirm({ action: canExport ? "add" : "import", selection: [row] });
              else if (entry) openWebUrl("https://isthereanydeal.com/game/" + encodeURIComponent(entry.slug) + "/info/");
            }}>{row.name} · {label}</DialogButton>}
          </React.Fragment>;
        })}
        {visible.length > limit && <DialogButton onClick={() => more(limit + 40)}>Load more</DialogButton>}
      </>}
    </Focusable></DialogBody>
  </ModalRoot>;
}
