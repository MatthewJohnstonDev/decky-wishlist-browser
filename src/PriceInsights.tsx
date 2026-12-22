import { focusGamepadElement } from "./gamepadFocus";
import { FaSteam } from "react-icons/fa";
import React, { useCallback, useMemo, useState } from "react";
import { DetailCache, useDetailData } from "./detailCache";
import { call } from "@decky/api";
import { DialogButton, Focusable } from "@decky/ui";
import { historyBoundary, historyStats, rangeStart, rateDeal, DAY, type Change, type Scope } from "./priceHistory";
import { compareHistoricalLow, computeDealMetrics, countdown, formatPrice, formatPriceGap, rangePosition, type StoreOffer } from "./utils";
import type { WishlistGame } from "./types";

type Response = { changes?: Change[]; error?: string };
const ranges = [[3, "3M"], [6, "6M"], [12, "1Y"], [0, "All"]] as const;
const scopes: Scope[] = ["Both", "Steam", "Other stores"];
const row = { display: "flex", gap: 6, alignItems: "center" };
const button = { minWidth: 0, width: "auto", fontSize: "1em", padding: ".4em .7em" };
const blue = "#72ccff";
const green = "#b9e971";
const color = (p: Change) => p.shopId === 61 ? blue : green;
const date = (time: number) => new Date(time * 1000).toLocaleDateString(undefined,
  { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

interface ChartProps {
  data: ReturnType<typeof historyStats>;
  start: number;
  now: number;
  money: (price: number) => string;
}

function HistoryChart({ data, start, now, money }: ChartProps) {
  const { points, low, average } = data;
  const [cursor, setCursor] = useState<number | null>(null);
  if (!low || !points.length) return <div style={{ padding: "40px 0", textAlign: "center" }}>
    No recorded price changes in this range. Try All or another store selection.
  </div>;
  const index = Math.min(cursor ?? points.length - 1, points.length - 1);
  const selected = points[index];
  const stepCursor = (source: EventTarget | null, next: number) => {
    setCursor(next);
    if (!(source instanceof HTMLElement) || (next !== 0 && next !== points.length - 1)) return;
    // Reaching the end disables the pressed button. Keep gamepad focus on the chart row.
    const row = source.closest(".dwb-history-cursor");
    if (!row || !source.matches(".gpfocus, :focus")) return;
    window.requestAnimationFrame(() => {
      if (!row.isConnected) return;
      const other = row.querySelector<HTMLElement>("button:enabled, .DialogButton:not(.Disabled):not(:disabled)");
      if (other) focusGamepadElement(null, other);
    });
  };
  const from = start || Math.min(points[0].time, now - DAY);
  const peak = points.reduce((max, p) => Math.max(max, p.price), average ?? 0);
  const x = (time: number) => 90 + 560 * (time - from) / (now - from);
  const y = (price: number) => 137 - price * 120 / Math.max(1, peak);
  const guide = (price: number, stroke: string, pattern: string) => (
    <line x1={90} x2={650} y1={y(price)} y2={y(price)} stroke={stroke} strokeDasharray={pattern} />
  );
  return <>
    <svg viewBox="0 0 664 162" role="img" aria-label="Lowest recorded price changes per day"
      style={{ width: "100%", margin: "0 auto", display: "block", background: "#101923", borderRadius: 6, cursor: "pointer" }}
      onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const target = (event.clientX - rect.left) * 664 / rect.width;
        setCursor(points.reduce((best, p, i) =>
          Math.abs(x(p.time) - target) < Math.abs(x(points[best].time) - target) ? i : best, 0));
      }}>
      {[0, 0.5, 1].map(f => <g key={f}>
        <line x1="90" x2="650" y1={137 - f * 120} y2={137 - f * 120} stroke="#304153" />
        <text x={81} y={141 - f * 120} textAnchor="end" fill="#bdcedb" fontSize="11">
          {money(Math.round(peak * f))}
        </text>
      </g>)}
      {average !== null && guide(average, "#afbdcb", "1 3")}
      {guide(low.price, "#ffdb77", "7 3")}
      <line x1={x(selected.time)} x2={x(selected.time)} y1="8" y2="137" stroke="#ffffff80" />
      {points.map((p, i) => <g key={p.shopId + "-" + p.time}
        transform={`translate(${x(p.time)} ${y(p.price)})`} fill={color(p)} opacity={i === index ? 1 : 0.85}>
        {p.shopId === 61 ? <circle r="2.8" /> : <path d="M0 -3.6 L3.6 0 0 3.6 -3.6 0Z" />}
      </g>)}
      <circle cx={x(selected.time)} cy={y(selected.price)} r="5.5" stroke="white" strokeWidth="1.5" fill="none" />
      <text x="90" y="155" fill="#bdcedb" fontSize="11">{date(from)}</text>
      <text x="650" y="155" fill="#bdcedb" fontSize="11" textAnchor="end">{date(now)}</text>
    </svg>
    <Focusable className="dwb-history-cursor" flow-children="row" style={{ ...row, marginTop: 5 }}>
      <DialogButton style={button} disabled={index === 0} onClick={e => stepCursor(e.currentTarget, index - 1)}>‹ Earlier</DialogButton>
      <div style={{ flex: 1, textAlign: "center", color: color(selected), overflow: "hidden",
        textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        <b>{index + 1} / {points.length}</b> · {date(selected.time)} · {selected.shop} · <b>{money(selected.price)}</b>
        {selected.cut > 0 && ` (−${selected.cut}%)`}
      </div>
      <DialogButton style={button} disabled={index === points.length - 1} onClick={e => stepCursor(e.currentTarget, index + 1)}>Later ›</DialogButton>
    </Focusable>
    <div className="dwb-history-stats">
      {[
        ["Range low", money(low.price), date(low.time)],
        ["Average sale", average === null ? "—" : money(average), data.saleDays + " sampled days"],
        ["Typical discount", data.typical === null ? "—" : data.typical + "%", "Median"],
        ["Sale interval", data.interval == null ? "—" : Math.round(data.interval) + " days", "Same-store gaps"],
      ].map(([label, value, note]) => <div key={label}>
        {label}<strong>{value}</strong>
        <small>{note}</small>
      </div>)}
    </div>
  </>;
}

interface Props {
  game: WishlistGame;
  listing?: WishlistGame;
  id: string | null;
  country: string;
  tab?: "Overview" | "All Deals" | "Price History" | "Steam Reviews" | "Metacritic";
  best?: StoreOffer;
  now?: number;
  configured?: boolean;
  loading?: boolean;
}

export function usePriceHistory({ game, id, country, tab = "Price History",
  now = Date.now() / 1000, configured, loading }: Props) {
  const [history] = useState(() => new DetailCache<Response>(8, 120_000, r => !r.error));
  const historyId = configured === false ? null : id;
  const fetchHistory = useCallback(() => call<[string, string], Response>("get_price_history", historyId!, country),
    [historyId, country]);
  const chart = tab === "Price History";
  const response = useDetailData(history, historyId ? country + ":" + historyId : null, fetchHistory, chart ? 0 : 400);
  const result = response === null ? { error: "Price history unavailable. Try again later." } : response;

  const deal = computeDealMetrics(game, now);
  const currency = deal.currency?.length === 3 ? deal.currency : result?.changes?.[0]?.currency || deal.currency;
  const money = (value: number) => formatPrice(value, currency);
  const changes = result?.changes;
  const end = historyBoundary(changes, now, true);
  const all = useMemo(() => chart ? historyStats(changes ?? [], currency, "Both", 0, now) : null,
    [chart, changes, currency, end]);
  // The header needs just the minimum, without allocating and sorting chart series.
  const minimum = useMemo(() => all ? all.low : changes?.reduce<Change | undefined>((low, item) =>
    item.currency === currency && item.time >= 0 && item.time <= now && (!low || item.price <= low.price)
      ? item : low, undefined), [all, changes, currency, end]);
  const recorded = game.itad?.lowest;
  const known = recorded && recorded.currency === currency ? recorded.priceCents : null;
  const low = known == null ? minimum?.price : Math.min(known, minimum?.price ?? Infinity);
  const overviewDate = recorded?.timestamp && recorded.currency === currency && known === low
    ? Date.parse(recorded.timestamp) / 1000 : NaN;
  const last = Math.max(minimum && minimum.price === low ? minimum.time : 0,
    Number.isFinite(overviewDate) ? overviewDate : 0);
  const pending = loading || (historyId && !result);
  return { result, deal, currency, money, all, low, last, pending, now };
}

type PriceProps = Props & { history: ReturnType<typeof usePriceHistory> };

export function HeaderPrice({ game, listing = game, best, history, loading, onOpenSteam }:
  PriceProps & { onOpenSteam: () => void }) {
  const { money, low, currency } = history;
  if (!best) {
    return <div className="dwb-header-price">
      {game.isComingSoon ? "Price TBA" : loading ? "Checking prices…" : "No price available"}
    </div>;
  }

  // Use the same Steam base for every store, even if a retailer quotes a different list price.
  const steamBase = listing.originalPriceCents ?? (listing.discountPct === 0 ? listing.priceCents : null)
    ?? game.originalPriceCents;
  const regular = steamBase ?? (best.steam === false ? best.regular : null);
  const discounted = regular != null && regular > best.price;
  const saving = discounted
    ? Math.min(best.price === 0 ? 100 : 99, Math.round(100 * (regular - best.price) / regular))
    : 0;
  const { isHistoricalLow, isNearHistoricalLow } = compareHistoricalLow(best.price, low);
  const gap = low != null && !game.isFree ? best.price - low : null;
  const { steamCents } = history.deal;
  const steamAction = !best.steam && steamCents != null && best.price < steamCents
    ? "Open Steam Store · " + money(steamCents) : null;
  // If Steam is at full price its shortcut already shows that amount.
  const showBase = discounted && !(steamAction && regular === steamCents);
  return (
    <div className="dwb-header-price">
      <div className="dwb-header-offer">
        <div className="dwb-header-amount">
          <strong data-discounted={discounted}>{money(best.price)}</strong>
          {saving > 0 && <span className="dwb-header-saving" title="Off the displayed base price">-{saving}%</span>}
          {showBase && <s className="dwb-header-base" title={steamBase != null ? "Steam base" : "Store base"}>
            {formatPrice(regular, currency, listing.originalPriceCents === regular ? listing.formattedOriginalPrice : null)}
          </s>}
        </div>
        {gap != null && <span className="dwb-header-low"
          data-low={isHistoricalLow ? "record" : isNearHistoricalLow ? "near" : "normal"}>
          {isHistoricalLow ? "★ All-time low" :
            formatPriceGap(gap, currency) + " above all-time low"}
        </span>}
      </div>
      {steamAction && steamCents != null && <DialogButton className="dwb-steam-shortcut" aria-label={steamAction}
        onOKActionDescription={steamAction} onClick={onOpenSteam}>
        <FaSteam aria-hidden="true" /> Steam {money(steamCents)} ↗
      </DialogButton>}
    </div>
  );
}

export function PriceInsights({ game, id, country, tab = "Price History", best, configured, loading, history }: PriceProps) {
  const [months, setMonths] = useState(12);
  const [scope, setScope] = useState<Scope>("Both");
  const { result, deal, currency, money, all, low, last, pending, now } = history;
  const { bestPriceCents: price, steamCents } = deal;
  const start = rangeStart(now, months);
  const first = historyBoundary(result?.changes, start);
  const data = useMemo(() => !all || (!first && scope === "Both") ? all :
    historyStats(result?.changes ?? [], currency, scope, start, now), [all, result?.changes, scope, currency, first]);
  if (tab !== "Price History" || !all || !data) return null;
  const rating = pending ? null : rateDeal(price, low, all.average);
  const difference = price != null && low != null ? price - low : null;
  const position = price == null ? null : rangePosition(low, price, best?.regular ?? null);
  const unavailable = configured === false ? "For price history, add an IsThereAnyDeal key in Settings → Services & data."
    : !id && !loading ? "No IsThereAnyDeal match for this title." : result?.error;
  const comparison = (
    <div className="dwb-comparison">
      <section>
        <div className="dwb-kicker">{loading ? "Checking prices…" : "Best available deal"}</div>
        {best ? <>
          <div className="dwb-best-price">
            <strong>{money(best.price)}</strong>
            {best.cut > 0 && <b>−{best.cut}%</b>}
            {best.regular != null && best.regular > best.price && <s>{money(best.regular)}</s>}
          </div>
          <div>{best.shop} · {best.platform}{best.voucher && " · Code " + best.voucher}</div>
          {rating && <div style={{ color: rating.color, marginTop: 6 }}><b>{rating.name}</b> · {rating.reason}</div>}
          {deal.expiry && <div style={{ color: "#ffcc83" }}>{countdown(deal.expiry, now)}</div>}
        </> : <p>{game.isComingSoon ? "Preorder price unavailable" : "No current price available"}</p>}
        {!!game.itad?.bundledCount && <small>Previously in {game.itad.bundledCount} bundles</small>}
      </section>
      <section>
        <div className="dwb-kicker">Price comparison</div>
        <dl>
          <dt>All-time low{last ? " · " + date(last) : ""}</dt><dd>{low == null ? "—" : money(low)}</dd>
          <dt>Average sale</dt><dd>{all.average == null ? "—" : money(all.average)}</dd>
          <dt>Steam price</dt><dd>{steamCents == null ? "—" : money(steamCents)}</dd>
          {price != null && steamCents != null && price < steamCents &&
            <><dt>Save vs Steam</dt><dd style={{ color: green }}>{formatPriceGap(steamCents - price, currency)}</dd></>}
        </dl>
        {position !== null && best?.regular != null && <>
          <div className="dwb-range"><i style={{ left: position + "%" }} /></div>
          <div className="dwb-scale"><span>Low</span><span>Now {money(best.price)}</span><span>Regular {money(best.regular)}</span></div>
        </>}
        {difference != null && difference !== 0 && <small>{formatPriceGap(Math.abs(difference), currency)} {difference > 0 ? "above" : "below"} all-time low</small>}
      </section>
    </div>
  );
  return (
    <Focusable flow-children="column" className="dwb-history">
        <div className="dwb-history-summary">
          <strong title={deal.bestShopName} style={{ fontSize: "1.14em", color: "white" }}>
            {price == null ? "Price unavailable" : money(price) + " · " + deal.bestShopName}
          </strong>
          {rating && <strong style={{ color: rating.color }}>{rating.name} · {rating.reason}</strong>}
          {low != null && <span>Recorded low {money(low)}{last ? " · " + date(last) : ""}</span>}
        </div>
        <Focusable flow-children="row" className="dwb-history-controls">
          {ranges.map(([value, label]) => <DialogButton key={label} style={button} aria-pressed={months === value}
            onClick={() => setMonths(value)}>{months === value && "✓ "}{label}</DialogButton>)}
          <span style={{ flex: 1 }} />
          {scopes.map(s => <DialogButton key={s} style={button} aria-pressed={scope === s}
            onClick={() => setScope(s)}>{scope === s && "✓ "}{s}</DialogButton>)}
        </Focusable>
        {unavailable ? <p>{unavailable}</p> : !result ? <p>Loading price history…</p> : <>
          <div className="dwb-history-legend">
            <span style={{ color: blue }}>● Steam</span><span style={{ color: green }}>◆ Other stores</span>
            <span style={{ color: "#ffdb77" }}>━ Range low</span><span>··· Average sale</span>
          </div>
          <HistoryChart key={scope + months} data={data} start={start} now={now} money={money} />
          <div style={{ fontSize: ".88em" }}>ITAD · {country} · {currency} · Daily lows from recorded changes · No DRM filter · Rating uses all history</div>
        </>}
        {comparison}
    </Focusable>
  );
}
