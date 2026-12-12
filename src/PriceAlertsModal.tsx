import React, { useEffect, useState } from "react";
import { DialogBody, DialogButton, DialogButtonPrimary, DialogHeader, Focusable, ModalRoot, TextField } from "@decky/ui";
import { toaster } from "@decky/api";
import { parseTarget, type PriceAlert } from "./alerts";
import { checkAlerts, loadAlerts, subscribeAlerts, updateAlert } from "./alertService";
import { detectCurrentSteamId, openSteamStorePage } from "./steamClient";
import type { WishlistGame } from "./types";
import { computeDealMetrics, formatPrice } from "./utils";

const row = { display: "flex", gap: 6 };
const compact = { flex: 1, minWidth: 0, padding: "6px 8px", fontSize: 14 };
const caption = { fontSize: 14, color: "#becedb", lineHeight: 1.4 };
const modes = ["price", "discount", "low"] as const;
const labels = { price: "Price", discount: "Discount", low: "Historical low" };
const describe = (a: PriceAlert) => a.mode === "low" ? labels.low :
  a.mode === "price" ? "≤ " + formatPrice(a.target, a.currency) : "≥ " + a.target + "% off";

interface Props { game?: WishlistGame; closeModal?: () => void }

export function PriceAlertsModal({ game, closeModal }: Props) {
  const [account] = useState(detectCurrentSteamId);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(game?.appId);
  const [confirm, setConfirm] = useState(false);
  const [mode, setMode] = useState<PriceAlert["mode"]>("price");
  const [steam, setSteam] = useState(false);
  const [input, setInput] = useState("");
  const saved = alerts.find(a => a.appId === selected);
  const deal = game && computeDealMetrics(game);
  const currency = deal?.currency || saved?.currency || "";
  const name = game?.name || saved?.name || "";
  const price = deal ? steam ? deal.steamCents : deal.bestPriceCents : saved?.last?.price;
  const changedCurrency = saved && saved.currency !== currency;
  const target = parseTarget(mode, input);
  const active = alerts.filter(a => !a.paused).length;

  const edit = (a: PriceAlert) => {
    setSelected(a.appId);
    setMode(a.mode);
    setSteam(a.steamOnly);
    setInput(deal && deal.currency !== a.currency && a.mode === "price" ? "" : String(a.mode === "price" ? a.target / 100 : a.target));
    setError("");
  };
  useEffect(() => {
    const reload = () => {
      try {
        const items = loadAlerts(account);
        setAlerts(items);
        return items;
      } catch {
        setError(account ? "Couldn’t read saved alerts on this device." : "Sign in to Steam to manage alerts.");
      }
    };
    const existing = reload()?.find(a => a.appId === game?.appId);
    if (existing) edit(existing);
    else if (deal?.bestPriceCents != null) setInput(String(Math.floor(deal.bestPriceCents * 0.8) / 100));
    return subscribeAlerts(reload);
  }, [account, game]);

  const back = () => {
    setError("");
    if (confirm) setConfirm(false);
    else if (game || !selected) closeModal?.();
    else setSelected(undefined);
  };
  const commit = (next?: PriceAlert) => {
    if (!selected) return;
    try {
      updateAlert(account, selected, next);
    } catch {
      setError("Couldn’t save alerts. Check your Steam account and local storage.");
      return;
    }
    setConfirm(false);
    setError("");
    if (game) closeModal?.();
    else setSelected(undefined);
    toaster.toast({ title: next ? next.paused ? "Alert paused" : "Price alert saved" : "Alert removed", body: name });
    if (next && !next.paused) void checkAlerts(account, selected).catch(() =>
      toaster.toast({ title: "Price check unavailable", body: "Saved. Will retry on the next check." }));
  };
  const save = () => {
    if (target == null || !selected) return;
    const same = saved && saved.currency === currency && saved.mode === mode &&
      saved.target === target && saved.steamOnly === steam;
    commit({ ...(same ? saved : {}), appId: selected, name, currency, mode, target, steamOnly: steam, paused: false });
  };
  const check = async () => {
    setBusy(true);
    setError("");
    try { await checkAlerts(account); }
    catch { setError("Couldn’t check prices. Try again later."); }
    finally { setBusy(false); }
  };

  return <ModalRoot closeModal={closeModal} onCancel={back}>
    <DialogHeader>{selected ? saved ? "Edit price alert" : "New price alert" : "Price alerts"}</DialogHeader>
    <DialogBody>
      <Focusable flow-children="column" style={{ ...row, flexDirection: "column", gap: 10,
        maxHeight: "62vh", overflowY: "auto", padding: 6 }}>
        {error && <div role="alert">{error}</div>}
        {selected ? <>
          <strong>{name}</strong>
          {confirm ? <>
            <div>Remove this price alert?</div>
            <DialogButton onClick={back}>Keep alert</DialogButton>
            <DialogButton onClick={() => commit()}>Remove alert</DialogButton>
          </> : <>
            <div style={caption}>{price != null && (game ? steam ? "Steam price " : "Best price " : "Last price ") + formatPrice(price, currency)}
              {game?.itad?.lowest?.currency === currency && game.itad.lowest.priceCents != null &&
                " · Historical low " + formatPrice(game.itad.lowest.priceCents, currency)}</div>
            {changedCurrency && <small>Previous alert in {saved.currency}. Saving replaces it with a {currency} alert.</small>}
            <Focusable flow-children="row" style={row}>
              {modes.map(m => <DialogButton key={m} style={compact} aria-pressed={m === mode} onClick={() => {
                if (mode === m) return;
                setMode(m);
                setInput(m === "discount" ? "50" : price != null ? String(price / 100) : "");
              }}>{m === mode && "✓ "}{labels[m]}</DialogButton>)}
            </Focusable>
            {mode === "low" ? <div style={caption}>Notify at or below the recorded ITAD low. Requires an ITAD key and a recorded low.</div> :
              <TextField label={mode === "price" ? "At or below (" + currency + ")" : "At least (% off)"}
                value={input} bShowClearAction onChange={e => setInput(e.target.value)} />}
            {mode === "price" && price != null && price > 0 && <Focusable flow-children="row" style={row}>
              {[10, 25, 50].map(p => <DialogButton key={p} style={compact}
                onClick={() => setInput(String(Math.floor(price * (100 - p) / 100) / 100))}>{p}% lower</DialogButton>)}
            </Focusable>}
            {mode === "discount" && <Focusable flow-children="row" style={row}>
              {[25, 50, 75, 90].map(p => <DialogButton key={p} style={compact} onClick={() => setInput(String(p))}>{p}%</DialogButton>)}
            </Focusable>}
            {target == null && <small>{mode === "price" ? "Enter a price with up to two decimal places." : "Enter a whole number from 1 to 100."}</small>}
            <DialogButton onClick={() => setSteam(!steam)}>{steam ? "Steam only" : "Best price across enabled stores"} ↻</DialogButton>
            <div style={caption}>Checks the selected offer now and hourly while Decky is running. You’ll be notified once per match.</div>
            <DialogButtonPrimary disabled={!account || target == null || !currency} onClick={save}>
              {saved?.paused ? "Save and resume" : "Save alert"}
            </DialogButtonPrimary>
            {saved && !saved.paused && <DialogButton onClick={() => commit({ ...saved, paused: true })}>Pause alert</DialogButton>}
            {!game && <DialogButton onClick={() => { closeModal?.(); openSteamStorePage(selected); }}>Open Steam Store</DialogButton>}
            {saved && <DialogButton onClick={() => setConfirm(true)}>Remove alert…</DialogButton>}
          </>}
        </> : <>
          <div style={caption}>{alerts.length ? active + " active · " + (alerts.length - active) + " paused · Select a game to edit."
            : "Choose Price alert from Game actions on a game to start watching it."}</div>
          {!!alerts.length && <DialogButton disabled={busy || !active} onClick={check}>{busy ? "Checking…" : "Check now"}</DialogButton>}
          {alerts.map(a => {
            const expired = a.last?.expiry && a.last.expiry <= Date.now() / 1000;
            const status = a.paused ? "Paused" : a.issue || (expired ? "Offer ended" : a.matched ? "Target met" : "Watching");
            return <DialogButton key={a.appId} onClick={() => edit(a)}
              style={{ textAlign: "left", whiteSpace: "normal", lineHeight: 1.4, padding: 10, flexShrink: 0 }}>
              {a.name} · {describe(a)}
              <div style={{ fontSize: 13, opacity: .9 }}>{status} · {a.steamOnly ? "Steam only" : "Best price"}
                {a.last && " · " + formatPrice(a.last.price, a.currency) + " at " + a.last.shop + " · " +
                  new Date(a.last.checked * 1000).toLocaleString()}</div>
            </DialogButton>;
          })}
        </>}
      </Focusable>
    </DialogBody>
  </ModalRoot>;
}
