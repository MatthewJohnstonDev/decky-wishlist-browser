/**
 * Shared colours and spacing for every Wishlist Browser surface.
 *
 * Each stylesheet that can render on its own (the browser page, Settings opened from Quick Access)
 * starts with THEME_ROOT, so the variables exist wherever the plugin draws. Colours that need an
 * alpha channel are stored as RGB channels: use them as `rgba(var(--dwb-accent), .24)`.
 *
 * Inline styles use the same variables through `token`, e.g. `color: token.textSoft`.
 */
export const THEME_ROOT = `
:root {
  --dwb-accent: 102,192,244;
  --dwb-accent-solid: #66c0f4;
  --dwb-accent-text: #a5d9fa;
  --dwb-link: #1a9fff;
  --dwb-text: #ffffff;
  --dwb-text-body: #d5e2ed;
  --dwb-text-soft: #c6d4df;
  --dwb-text-muted: #a9bfd2;
  --dwb-text-dim: #8f98a0;
  --dwb-ink: #142434;
  --dwb-gold: #ffda70;
  --dwb-mint: #83e6bf;
  --dwb-warn: #ffcc83;
  --dwb-danger: #ffb4b4;
  --dwb-danger-rgb: 229,115,115;
  --dwb-sale-bg: #466318;
  --dwb-sale-text: #d4ff67;
  --dwb-sale-price: #c5f862;
  --dwb-white: 255,255,255;
  --dwb-black: 0,0,0;
  --dwb-surface: rgba(24,34,48,.92);
  --dwb-surface-raised: rgba(23,38,54,.94);
  --dwb-surface-sunken: rgba(0,0,0,.24);
  --dwb-line: rgba(255,255,255,.08);
  --dwb-line-strong: rgba(255,255,255,.14);
  --dwb-focus-ring: 0 0 0 2px rgba(102,192,244,.5);
  --dwb-space-1: 4px;
  --dwb-space-2: 8px;
  --dwb-space-3: 12px;
  --dwb-space-4: 16px;
  --dwb-space-5: 28px;
  --dwb-radius-sm: 4px;
  --dwb-radius: 6px;
  --dwb-radius-md: 8px;
  --dwb-radius-lg: 10px;
}
`;

/** CSS variable references for inline styles. */
export const token = {
  accent: "var(--dwb-accent-solid)",
  ink: "var(--dwb-ink)",
  accentText: "var(--dwb-accent-text)",
  link: "var(--dwb-link)",
  text: "var(--dwb-text)",
  textBody: "var(--dwb-text-body)",
  textSoft: "var(--dwb-text-soft)",
  textMuted: "var(--dwb-text-muted)",
  textDim: "var(--dwb-text-dim)",
  gold: "var(--dwb-gold)",
  mint: "var(--dwb-mint)",
  warn: "var(--dwb-warn)",
  danger: "var(--dwb-danger)",
  surfaceSunken: "var(--dwb-surface-sunken)",
  line: "var(--dwb-line)",
  lineStrong: "var(--dwb-line-strong)",
  space1: "var(--dwb-space-1)",
  space2: "var(--dwb-space-2)",
  space3: "var(--dwb-space-3)",
  space4: "var(--dwb-space-4)",
  space5: "var(--dwb-space-5)",
  radius: "var(--dwb-radius)",
  radiusMd: "var(--dwb-radius-md)",
  radiusLg: "var(--dwb-radius-lg)",
} as const;

/** `rgba()` of a channel variable, e.g. `alpha("accent", .2)`. */
export function alpha(channels: "accent" | "white" | "black" | "danger-rgb", opacity: number): string {
  return `rgba(var(--dwb-${channels}),${opacity})`;
}
