import type { HltbData, HltbDisplayMode } from "./types";

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  CAD: "CA$",
  AUD: "A$",
  NZD: "NZ$",
  GBP: "£",
  EUR: "€",
  CHF: "CHF ",
  NOK: "kr ",
  JPY: "¥",
  KRW: "₩",
  CNY: "¥",
  HKD: "HK$",
  TWD: "NT$",
  SGD: "S$",
  INR: "₹",
  BRL: "R$",
  MXN: "Mex$",
  PLN: "zł ",
  UAH: "₴",
  ZAR: "R ",
  ILS: "₪",
};

export const COUNTRY_TO_CURRENCY: Record<string, string> = {
  US: "USD",
  CA: "CAD",
  AU: "AUD",
  NZ: "NZD",
  GB: "GBP",
  UK: "GBP",
  CH: "CHF",
  LI: "CHF",
  NO: "NOK",
  JP: "JPY",
  KR: "KRW",
  CN: "CNY",
  HK: "HKD",
  TW: "TWD",
  SG: "SGD",
  MY: "MYR",
  TH: "THB",
  ID: "IDR",
  PH: "PHP",
  VN: "VND",
  IN: "INR",
  BR: "BRL",
  MX: "MXN",
  CL: "CLP",
  CO: "COP",
  PE: "PEN",
  UY: "UYU",
  CR: "CRC",
  ZA: "ZAR",
  UA: "UAH",
  KZ: "KZT",
  RU: "RUB",
  IL: "ILS",
  SA: "SAR",
  AE: "AED",
  KW: "KWD",
  QA: "QAR",
  AR: "USD",
  TR: "USD",
  PL: "PLN",
  DE: "EUR",
  FR: "EUR",
  ES: "EUR",
  IT: "EUR",
  NL: "EUR",
  BE: "EUR",
  AT: "EUR",
  PT: "EUR",
  FI: "EUR",
  IE: "EUR",
  GR: "EUR",
  SK: "EUR",
  SI: "EUR",
  EE: "EUR",
  LV: "EUR",
  LT: "EUR",
  LU: "EUR",
  MT: "EUR",
  CY: "EUR",
  HR: "EUR",
  SE: "EUR",
  DK: "EUR",
  CZ: "EUR",
  HU: "EUR",
  RO: "EUR",
  BG: "EUR",
  IS: "EUR",
};

export function formatShortPriceLimit(
  maxPrice: number,
  countryOrCurrency: string = "US"
): string {
  if (!maxPrice || maxPrice <= 0) {
    return "Any";
  }
  const code = (countryOrCurrency || "US").toUpperCase();
  const currency = COUNTRY_TO_CURRENCY[code] ?? (/^[A-Z]{3}$/.test(code) ? code : "USD");
  const sym = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  return `≤ ${sym}${maxPrice}`;
}

export function formatPriceFilterLabel(maxPrice: number, countryOrCurrency: string = "US"): string {
  if (!maxPrice || maxPrice <= 0) {
    return "Price: Any";
  }
  return `Price: ${formatShortPriceLimit(maxPrice, countryOrCurrency)}`;
}

const WHOLE_UNIT_CURRENCIES = new Set(["JPY", "KRW", "VND", "CLP", "IDR"]);

export function formatPrice(
  cents: number | null | undefined,
  currency: string = "USD",
  formattedFallback?: string | null
): string {
  if (formattedFallback && formattedFallback.trim()) {
    return formattedFallback.trim();
  }
  if (cents === null || cents === undefined || Number.isNaN(cents)) {
    return "";
  }
  if (cents <= 0) {
    return "Free";
  }
  const code = (currency || "USD").toUpperCase();
  const upperCurr = COUNTRY_TO_CURRENCY[code] || code;
  const sym = CURRENCY_SYMBOLS[upperCurr] ?? `${upperCurr} `;
  if (WHOLE_UNIT_CURRENCIES.has(upperCurr)) {
    return `${sym}${Math.round(cents / 100)}`;
  }
  return `${sym}${(cents / 100).toFixed(2)}`;
}

export function formatPriceGap(cents: number, currency: string): string {
  const code = currency.toUpperCase();
  return (COUNTRY_TO_CURRENCY[code] ?? code) === "GBP" && cents < 100
    ? cents + "p" : formatPrice(cents, code);
}

export function formatHltbHours(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours <= 0) {
    return "";
  }
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))}m`;
  }
  if (hours >= 100) {
    return `${Math.round(hours)}h`;
  }
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
}

export function formatHltbPill(
  hltb: HltbData | null | undefined,
  mode: HltbDisplayMode
): string | null {
  if (mode === "off" || !hltb || hltb.status !== "ok") {
    return null;
  }

  if (mode === "all") {
    const parts: string[] = [];
    const main = formatHltbHours(hltb.mainHours);
    const extra = formatHltbHours(hltb.mainExtraHours);
    const comp = formatHltbHours(hltb.completionistHours);
    if (main) parts.push(`Main ${main}`);
    if (extra) parts.push(`+Ex ${extra}`);
    if (comp) parts.push(`100% ${comp}`);
    return parts.length > 0 ? parts.join(" · ") : null;
  }

  const main = formatHltbHours(hltb.mainHours);
  const extra = formatHltbHours(hltb.mainExtraHours);
  const complete = formatHltbHours(hltb.completionistHours);
  const all = formatHltbHours(hltb.allStylesHours);
  if (mode === "main" && main) return main;
  if (mode === "main_extra" && extra) return `+Ex ${extra}`;
  if (mode === "completionist" && complete) return `100% ${complete}`;
  if (mode === "completionist" && extra) return `+Ex ${extra}`;
  if (main) return `Main ${main}`;
  if (extra) return `+Ex ${extra}`;
  return all ? `All styles ${all}` : null;
}

export function formatFamilyBadgeLabel(copies: number): string {
  if (!Number.isFinite(copies) || copies <= 0) return "";
  return copies > 1 ? `In Family (${copies})` : "In Family";
}

export function formatReviewCount(count: number): string {
  if (!count || count <= 0) return "";
  if (count >= 1000) {
    return `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k`;
  }
  return String(count);
}

const UTC_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export const UTC_FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function formatCalendarDate(
  epochSec: number | null | undefined,
  releaseText?: string | null
): string {
  if (typeof epochSec === "number" && Number.isFinite(epochSec) && epochSec > 0) {
    const dt = new Date(epochSec * 1000);
    if (!Number.isNaN(dt.getTime())) {
      const m = UTC_SHORT_MONTHS[dt.getUTCMonth()];
      const d = dt.getUTCDate();
      const y = dt.getUTCFullYear();
      return `${m} ${d}, ${y}`;
    }
  }
  if (releaseText && releaseText.trim()) {
    return releaseText.trim();
  }
  return "TBA";
}

export function formatReleaseDateShort(
  epochSec: number | null | undefined,
  releaseText?: string | null
): string | null {
  if (typeof epochSec === "number" && Number.isFinite(epochSec) && epochSec > 0) {
    const dt = new Date(epochSec * 1000);
    if (!Number.isNaN(dt.getTime())) {
      const m = UTC_SHORT_MONTHS[dt.getUTCMonth()];
      const y = dt.getUTCFullYear();
      return `${m} ${y}`;
    }
  }
  if (releaseText && releaseText.trim()) {
    return releaseText.trim();
  }
  return null;
}

export function formatRelativeReleaseAge(
  epochSec: number | null | undefined,
  nowEpochSec = Date.now() / 1000
): string | null {
  if (typeof epochSec !== "number" || !Number.isFinite(epochSec) || epochSec <= 0) {
    return null;
  }
  const ageSec = nowEpochSec - epochSec;
  if (ageSec < 0) {
    return null;
  }
  const days = Math.floor(ageSec / 86400);
  if (days <= 0) return "Released today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}
