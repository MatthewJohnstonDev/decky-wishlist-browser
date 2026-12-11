import React from "react";
import { FaGamepad, FaKeyboard } from "react-icons/fa";
import type { ControllerSupport } from "./types";
import { getDeckCompatInfo } from "./utils";

interface DeckCompatIconProps {
  category: number;
  size?: number;
  /** Adds a subtle dark drop-shadow so the badge pops over bright cover art. */
  withShadow?: boolean;
  style?: React.CSSProperties;
}

/**
 * SteamOS-style circular Steam Deck compatibility icon:
 *  - 3: Verified    (green circle with checkmark)
 *  - 2: Playable    (yellow circle with info "i")
 *  - 1: Unsupported (grey circle with prohibited slash)
 *  - 0: Unknown     (grey circle with question mark)
 */
export const DeckCompatIcon: React.FC<DeckCompatIconProps> = React.memo(({
  category,
  size = 20,
  withShadow = false,
  style,
}) => {
  const info = getDeckCompatInfo(category);
  const bgColor =
    category === 3
      ? "#59bf40"
      : category === 2
        ? "#ffc82c"
        : category === 1
          ? "#8b929a"
          : "#67707b";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      role="img"
      aria-label={info.label}
      style={{
        display: "inline-block",
        verticalAlign: "middle",
        flexShrink: 0,
        filter: withShadow ? "drop-shadow(0 2px 4px rgba(0, 0, 0, 0.78))" : undefined,
        ...style,
      }}
    >
      <circle cx="12" cy="12" r="11" fill={bgColor} />
      {category === 3 ? (
        <path
          d="M7.2 12.3L10.5 15.6L17.1 8.8"
          stroke="#0e141b"
          strokeWidth="2.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : category === 2 ? (
        <>
          <circle cx="12" cy="7.4" r="1.55" fill="#0e141b" />
          <rect x="10.65" y="10.5" width="2.7" height="6.8" rx="1.35" fill="#0e141b" />
        </>
      ) : category === 1 ? (
        <>
          <circle cx="12" cy="12" r="5.6" stroke="#0e141b" strokeWidth="2.2" />
          <line
            x1="8.1"
            y1="8.1"
            x2="15.9"
            y2="15.9"
            stroke="#0e141b"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <path
            d="M9.4 9.5C9.5 8 10.6 7.1 12.1 7.1C13.6 7.1 14.7 8 14.7 9.4C14.7 10.5 14 11.1 13.1 11.7C12.3 12.2 12 12.6 12 13.5V13.8"
            stroke="#0e141b"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <circle cx="12" cy="16.9" r="1.35" fill="#0e141b" />
        </>
      )}
    </svg>
  );
});

export function getControllerSupportLabel(
  support: ControllerSupport | undefined
): string | null {
  if (support === "full") return "Full Controller";
  if (support === "partial") return "Partial Controller";
  if (support === "none") return "Keyboard & Mouse";
  return null;
}

interface ControllerSupportIconProps {
  support: ControllerSupport | undefined;
  size?: number;
}

export const ControllerSupportIcon: React.FC<ControllerSupportIconProps> = React.memo(({
  support,
  size = 15,
}) => {
  if (support === "full") {
    return (
      <FaGamepad
        size={size}
        color="#ffffff"
        title="Full Controller Support"
        style={{ flexShrink: 0, display: "block" }}
      />
    );
  }
  if (support === "partial") {
    return (
      <FaGamepad
        size={size}
        color="#a9b7c6"
        title="Partial Controller Support"
        style={{ flexShrink: 0, display: "block", opacity: 0.78 }}
      />
    );
  }
  if (support === "none") {
    return (
      <FaKeyboard
        size={size}
        color="#c6d4df"
        title="Keyboard & Mouse"
        style={{ flexShrink: 0, display: "block" }}
      />
    );
  }
  return null;
});

interface DeckCompatBadgeProps {
  category: number;
  controllerSupport?: ControllerSupport;
}

/**
 * SteamOS-style bottom-right card overlay pairing controller/keyboard support
 * with the circular Steam Deck compatibility badge.
 */
export const DeckCompatBadge: React.FC<DeckCompatBadgeProps> = React.memo(({
  category,
  controllerSupport,
}) => {
  const hasDeck = category > 0;
  const hasInput =
    controllerSupport === "full" ||
    controllerSupport === "partial" ||
    controllerSupport === "none";

  if (!hasDeck && !hasInput) {
    return null;
  }

  return (
    <span
      style={{
        position: "absolute",
        bottom: "8px",
        right: "8px",
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        backgroundColor: "rgba(12, 18, 25, 0.84)",
        border: "1px solid rgba(255, 255, 255, 0.12)",
        borderRadius: "999px",
        padding: hasDeck && hasInput ? "3px 4px 3px 7px" : hasDeck ? "2px" : "4px 7px",
        lineHeight: 0,
        boxShadow: "0 2px 6px rgba(0, 0, 0, 0.55)",
      }}
    >
      {hasInput && <ControllerSupportIcon support={controllerSupport} size={14} />}
      {hasDeck && <DeckCompatIcon category={category} size={19} />}
    </span>
  );
});
