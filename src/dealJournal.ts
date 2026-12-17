import { toaster } from "@decky/api";
import { emptyJournal, isDealStillActive, matchesDealThreshold, normalizeNotifyMode, type Journal } from "./changes";
import type { NewDealsNotifyMode, WishlistGame } from "./types";
import { readDocument, writeDocument } from "./userData";
import { formatPrice } from "./utils";

interface NotificationCheck {
  games: WishlistGame[];
  mode: NewDealsNotifyMode;
  nowSec: number;
}

function notification(log: Journal, { games, mode, nowSec }: NotificationCheck) {
  const threshold = normalizeNotifyMode(mode);
  if (threshold === "off") return;
  const after = Math.max(log.seen, log.notifiedThrough ?? 0);
  const byId = new Map(games.map(g => [g.appId, g]));
  const matches = log.events.filter(e => e.at > after && matchesDealThreshold(e, threshold) &&
    isDealStillActive(e, byId.get(e.appId), nowSec));
  if (!matches.length) return;

  const count = new Set(matches.map(e => e.appId)).size;
  const lead = matches[0];
  const prefix = lead.historicalLow ? "All-time low · " : lead.nearLow ? "Near low · " : "";
  const description = lead.previousLowCents != null && lead.currency
    ? `${formatPrice(lead.priceCents, lead.currency)} · Previous low ${formatPrice(lead.previousLowCents, lead.currency)}`
    : lead.description;
  const plural = threshold === "all_time_low" ? "all-time lows" : threshold === "near_low" ? "near-low deals" : "new price drops";
  return {
    through: Math.max(...matches.map(e => e.at)),
    body: count === 1 ? `${lead.name}: ${prefix}${description}` : `${count} ${plural} in New Deals`,
  };
}

// Serialize foreground refreshes, marking deals seen, and background checks.
// A toast advances its own cursor so the deal still counts as unseen after delivery.
let pending = Promise.resolve();

export function updateJournal(
  account: string,
  change: (old: Journal) => Journal,
  check?: NotificationCheck,
  current: () => boolean = () => true
) {
  const task = pending.then(async () => {
    if (!current()) return;
    const { revision, data } = await readDocument(account, "changes", emptyJournal);
    if (!current()) return;
    let next = change(data);
    const alert = check && notification(next, check);
    if (alert) next = { ...next, notifiedThrough: alert.through };
    if (JSON.stringify(next) !== JSON.stringify(data)) {
      await writeDocument(account, "changes", revision, next);
    }
    if (!current()) return;
    if (alert) toaster.toast({ title: "Wishlist Browser", body: alert.body });
    return next;
  });
  pending = task.then(() => {}, () => {});
  return task;
}
