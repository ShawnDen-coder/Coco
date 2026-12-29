import {
  type ActionId,
  type AvatarHandle,
  BloubBot,
  type ExpressionId,
  type ExpressionValue,
  type RenderStatus,
  type StateValue,
  type ViewValue,
} from "@meowsora/bloub-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Default Coco mascot configuration sourced from meowsora/bloub (Octopus / Sticker / #15BAA6).
 */
export const COCO_LOGO_PRESET = {
  shape: "octopus",
  color: "#15BAA6",
  material: "sticker",
  expression: "natural",
  view: "up",
  theme: "dark",
  follow: false,
} as const;

const HERO_EXPRESSIONS: readonly ExpressionId[] = [
  "smile",
  "curious",
  "natural",
  "surprise",
  "focus",
];

const HERO_GESTURES: readonly ActionId[] = [
  "wink",
  "tilt",
  "hop",
  "glance",
  "nod",
  "peek",
  "laugh",
  "stretch",
];

export function CocoLogo({
  size = 32,
  state = "idle",
  expression,
  view,
  follow,
  interactive = false,
  animated = true,
  className,
  label = "Coco",
}: {
  size?: number;
  state?: StateValue;
  expression?: ExpressionValue;
  view?: ViewValue;
  follow?: boolean;
  interactive?: boolean;
  animated?: boolean;
  className?: string;
  label?: string;
}) {
  const [fallback, setFallback] = useState(false);
  const [moodIndex, setMoodIndex] = useState(0);
  const avatarRef = useRef<AvatarHandle>(null);
  const gestureIndexRef = useRef(0);

  const handleRenderStatus = useCallback((status: RenderStatus) => {
    setFallback(status !== "ready");
  }, []);

  const playNextGesture = useCallback(() => {
    const action = HERO_GESTURES[gestureIndexRef.current % HERO_GESTURES.length] ?? "wink";
    gestureIndexRef.current += 1;
    avatarRef.current?.play(action);
  }, []);

  useEffect(() => {
    if (!interactive || !animated || fallback) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    // Play a subtle greeting gesture shortly after the empty chat appears.
    const greetingTimer = window.setTimeout(() => {
      avatarRef.current?.play("wink");
    }, 650);

    let tick = 0;
    const interval = window.setInterval(() => {
      tick += 1;
      if (tick % 2 === 0) {
        setMoodIndex((prev) => (prev + 1) % HERO_EXPRESSIONS.length);
      }
      playNextGesture();
    }, 5_500);

    return () => {
      window.clearTimeout(greetingTimer);
      window.clearInterval(interval);
    };
  }, [interactive, animated, fallback, playNextGesture]);

  const activeExpression: ExpressionValue =
    expression ??
    (interactive ? (HERO_EXPRESSIONS[moodIndex] ?? "smile") : COCO_LOGO_PRESET.expression);
  const activeView: ViewValue = view ?? (interactive ? "auto" : COCO_LOGO_PRESET.view);
  const activeFollow = follow ?? interactive;

  const content =
    animated && !fallback ? (
      <BloubBot
        {...COCO_LOGO_PRESET}
        ref={avatarRef}
        expression={activeExpression}
        view={activeView}
        follow={activeFollow}
        size={size}
        state={state}
        onRenderStatus={handleRenderStatus}
        className="block h-full w-full"
      />
    ) : (
      <img
        src="/coco-logo.svg"
        alt=""
        width={size}
        height={size}
        draggable={false}
        className="block h-full w-full select-none object-contain"
      />
    );

  if (interactive) {
    return (
      <button
        type="button"
        aria-label={`${label}，点击切换表情`}
        title="点我互动一下"
        onClick={() => {
          setMoodIndex((prev) => (prev + 1) % HERO_EXPRESSIONS.length);
          playNextGesture();
        }}
        style={{ width: size, height: size }}
        className={cn(
          "relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 transition-transform hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      role="img"
      aria-label={label}
      style={{ width: size, height: size }}
      className={cn("relative inline-flex shrink-0 items-center justify-center", className)}
    >
      {content}
    </span>
  );
}
