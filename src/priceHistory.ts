export interface Change {
  time: number;
  price: number;
  shop: string;
  shopId: number;
  currency: string;
  cut: number;
}

export type Scope = "Both" | "Steam" | "Other stores";
export const DAY = 86400;

export function rangeStart(now: number, months: number) {
  if (!months) return 0;
  const date = new Date(now * 1000);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() - months, 1);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  date.setUTCDate(Math.min(day, last.getUTCDate()));
  return date.getTime() / 1000;
}

// The backend sorts changes by time. Locate the first included change
// (or the first excluded change for an inclusive upper bound).
export function historyBoundary(changes: Change[] | undefined, time: number, upper = false) {
  let lo = 0, hi = changes?.length ?? 0;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const stamp = changes![mid].time;
    if (stamp < time || (upper && stamp === time)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function median(numbers: number[]) {
  if (!numbers.length) return null;
  numbers.sort((a, b) => a - b);
  const mid = Math.floor(numbers.length / 2);
  return (numbers[mid] + numbers[Math.floor((numbers.length - 1) / 2)]) / 2;
}

// The API reports changes, not continuous availability. Plot one observed low
// per UTC day per series and sample sales once per day across the chosen scope.
export function historyStats(changes: Change[], currency: string, scope: Scope, start: number, now: number) {
  const daily = new Map<number, Change>();
  const sales = new Map<number, Change>();
  const previous = new Map<number, { discounted: boolean; start?: number }>();
  const gaps: number[] = [];
  let low: Change | undefined;
  for (const item of changes) {
    const steam = item.shopId === 61;
    if (item.currency !== currency || item.time > now || item.time < start ||
        (scope === "Steam" && !steam) || (scope === "Other stores" && steam)) continue;
    const day = Math.floor(item.time / DAY);
    const key = day * 2 + Number(steam);
    if (item.price <= (daily.get(key)?.price ?? Infinity)) daily.set(key, item);
    if (!low || item.price <= low.price) low = item;
    const prev = previous.get(item.shopId);
    const discounted = item.cut > 0;
    let lastStart = prev?.start;
    if (discounted) {
      if (!prev?.discounted) {
        if (lastStart !== undefined && day > lastStart) gaps.push(day - lastStart);
        lastStart = day;
      }
      if (item.price <= (sales.get(day)?.price ?? Infinity)) sales.set(day, item);
    }
    previous.set(item.shopId, { discounted, start: lastStart });
  }
  const offers = Array.from(sales.values());
  return {
    points: Array.from(daily.values()).sort((a, b) => a.time - b.time),
    low,
    average: offers.length ? Math.round(offers.reduce((sum, o) => sum + o.price, 0) / offers.length) : null,
    typical: median(offers.map(o => o.cut)),
    interval: median(gaps),
    saleDays: offers.length,
  };
}

export function rateDeal(price: number | null, low?: number | null, average?: number | null) {
  if (price == null) return null;
  if (low != null && low >= 0) {
    if (price <= low) return { name: "Outstanding", reason: "Matches or beats the recorded low", color: "#ffdb77" };
    if (price * 100 <= low * 105) return { name: "Excellent", reason: "Within 5% of the low", color: "#aff18b" };
    if (price * 100 <= low * 115) return { name: "Great", reason: "Within 15% of the low", color: "#89d6ff" };
  }
  if (average != null && price < average)
    return { name: "Good", reason: "Below the average sale price", color: "#dce9f3" };
  if (low != null && low > 0 && price * 100 >= low * 125)
    return { name: "Consider waiting", reason: "At least 25% above the low", color: "#ffc085" };
  if (low != null && low > 0)
    return { name: "Fair", reason: "More than 15% above the low", color: "#dce9f3" };
  return null;
}
