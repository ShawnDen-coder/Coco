/** @jsx h */
import type * as h from "react";

import { getWeatherTheme } from "./theme.js";

type CreateElement = typeof h.createElement;

function parseMinutes(hhmm: unknown) {
  if (typeof hhmm !== "string") return null;
  const parts = hhmm.split(":").map(Number);
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) return null;
  return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
}

// biome-ignore lint/correctness/noUnusedFunctionParameters: JSX uses h as the host element factory.
function renderCloudPath(h: CreateElement, fill: string, opacity = 1) {
  return (
    <path
      d="M7.5 18.5h10a3.5 3.5 0 0 0 .4-6.98 5 5 0 0 0-9.66-1.26A3.75 3.75 0 0 0 7.5 18.5Z"
      fill={fill}
      fillOpacity={opacity}
    />
  );
}

export function renderWeatherIcon(
  h: CreateElement,
  weatherCode: number | null,
  isDay = true,
  size = 20,
) {
  const { kind } = getWeatherTheme(weatherCode, isDay);
  const svgProps: React.SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    xmlns: "http://www.w3.org/2000/svg",
    style: { flexShrink: 0 },
  };

  if (kind === "clear" && isDay) {
    return (
      <svg {...svgProps} aria-hidden="true">
        <circle cx="12" cy="12" r="5" fill="#FDE047" />
        <path
          d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"
          stroke="#FEF08A"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (kind === "clear" && !isDay) {
    return (
      <svg {...svgProps} aria-hidden="true">
        <path d="M15.8 4.2a7.5 7.5 0 1 0 4 11.1A6.2 6.2 0 0 1 15.8 4.2Z" fill="#E0E7FF" />
        <circle cx="18.2" cy="6.4" r="1" fill="#FFFFFF" fillOpacity="0.9" />
        <circle cx="19.8" cy="10" r="0.75" fill="#FFFFFF" fillOpacity="0.7" />
      </svg>
    );
  }

  if (kind === "partly_cloudy") {
    return (
      <svg {...svgProps} aria-hidden="true">
        {isDay ? (
          <circle cx="15.5" cy="8.2" r="3.7" fill="#FDE047" />
        ) : (
          <path d="M16.4 4.4a4.2 4.2 0 1 0 2.3 6.2 3.5 3.5 0 0 1-2.3-6.2Z" fill="#E0E7FF" />
        )}
        {renderCloudPath(h, "#FFFFFF", 0.96)}
      </svg>
    );
  }

  if (kind === "rain") {
    return (
      <svg {...svgProps} aria-hidden="true">
        <g transform="translate(0 -1.5)">{renderCloudPath(h, "#E2E8F0", 0.95)}</g>
        <path
          d="M9 18.6l-.9 2.5M12.8 18.6l-.9 2.5M16.6 18.6l-.9 2.5"
          stroke="#7DD3FC"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (kind === "snow") {
    return (
      <svg {...svgProps} aria-hidden="true">
        <g transform="translate(0 -1.5)">{renderCloudPath(h, "#F1F5F9", 0.96)}</g>
        <circle cx="9" cy="19.8" r="1.1" fill="#BAE6FD" />
        <circle cx="12.8" cy="20.8" r="1.1" fill="#FFFFFF" />
        <circle cx="16.4" cy="19.5" r="1.1" fill="#BAE6FD" />
      </svg>
    );
  }

  if (kind === "thunder") {
    return (
      <svg {...svgProps} aria-hidden="true">
        <g transform="translate(0 -1.5)">{renderCloudPath(h, "#CBD5E1", 0.95)}</g>
        <path d="M13 15.8l-2.6 3.7h2.2l-.9 3.1 3.3-4.2h-2.3l.3-2.6Z" fill="#FACC15" />
      </svg>
    );
  }

  if (kind === "fog") {
    return (
      <svg {...svgProps} aria-hidden="true">
        <g transform="translate(0 -2.2)">{renderCloudPath(h, "#E2E8F0", 0.88)}</g>
        <path
          d="M6 17.5h12M7.5 20.4h9"
          stroke="#F1F5F9"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeOpacity="0.85"
        />
      </svg>
    );
  }

  return (
    <svg {...svgProps} aria-hidden="true">
      <g transform="translate(2.5 -2.2) scale(0.8)">{renderCloudPath(h, "#CBD5E1", 0.72)}</g>
      {renderCloudPath(h, "#FFFFFF", 0.96)}
    </svg>
  );
}

export function renderSolarArc(
  // biome-ignore lint/correctness/noUnusedFunctionParameters: JSX uses h as the host element factory.
  h: CreateElement,
  sunrise: string,
  sunset: string,
  observedAt: string,
) {
  const riseMin = parseMinutes(sunrise);
  const setMin = parseMinutes(sunset);
  const curPart =
    typeof observedAt === "string" && observedAt.includes("T")
      ? observedAt.split("T")[1]?.slice(0, 5)
      : "";
  const curMin = parseMinutes(curPart);
  let progress = null;
  if (riseMin !== null && setMin !== null && curMin !== null && setMin > riseMin) {
    progress = Math.max(0, Math.min(1, (curMin - riseMin) / (setMin - riseMin)));
  }
  const cx = progress !== null ? 10 + progress * 80 : 50;
  const cy = progress !== null ? 30 - Math.sin(progress * Math.PI) * 21 : 12;

  return (
    <svg width="100%" height="38" viewBox="0 0 100 38" fill="none" aria-hidden="true">
      <line x1="4" y1="30" x2="96" y2="30" stroke="rgba(255,255,255,0.28)" strokeWidth="1" />
      <path
        d="M10 30 Q 50 -10 90 30"
        stroke="rgba(255,255,255,0.5)"
        strokeWidth="1.6"
        strokeDasharray="3 3"
        fill="none"
      />
      {progress !== null ? (
        <circle
          cx={String(cx)}
          cy={String(cy)}
          r="4.2"
          fill="#FDE047"
          stroke="rgba(255,255,255,0.9)"
          strokeWidth="1.4"
        />
      ) : null}
    </svg>
  );
}
