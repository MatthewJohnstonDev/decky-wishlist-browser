import React from "react";

interface ItadIconProps {
  size?: number;
  color?: string;
  style?: React.CSSProperties;
}

/**
 * Official IsThereAnyDeal (ITAD) rocket-tag mark.
 * Pass `color` (e.g. "currentColor") for a monochrome silhouette inside badges,
 * or omit it to render in the official ITAD blue + white palette.
 */
export const ItadIcon: React.FC<ItadIconProps> = React.memo(({ size = 12, color, style }) => {
  const monochrome = Boolean(color);
  const bodyFill = color || "#3690ce";
  const tailFill = color || "#ffffff";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48.54 50.08"
      fill="none"
      aria-hidden="true"
      style={{
        display: "inline-block",
        verticalAlign: "middle",
        flexShrink: 0,
        ...style,
      }}
    >
      <path
        fill={bodyFill}
        d="M27.88,0,1,26.93H11.27L21.58,37.24V47.55L48.51,20.62V0ZM37.1,14.22a3,3,0,1,1,3.17-2.86A3,3,0,0,1,37.1,14.22Z"
      />
      <polygon fill={tailFill} points="17.9 37.51 11.05 30.66 0 48.56 17.9 37.51" />
      {!monochrome && (
        <>
          <polyline
            fill="#2f2e35"
            opacity="0.2"
            points="48.51 20.63 21.58 47.55 21.58 37.24"
          />
          <polygon
            fill="#ffffff"
            opacity="0.15"
            points="11.27 26.93 0.95 26.93 27.88 0 11.27 26.93"
          />
        </>
      )}
    </svg>
  );
});
