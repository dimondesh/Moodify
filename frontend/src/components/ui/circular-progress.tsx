import { cn } from "@/lib/utils";

const SIZE = 20;
const STROKE = 2.5;
const RADIUS = (SIZE - STROKE) / 2;
const LENGTH = 2 * Math.PI * RADIUS;
const RING = {
  cx: SIZE / 2,
  cy: SIZE / 2,
  r: RADIUS,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: STROKE,
} as const;

/** Progress ring (same as the admin's); a spinning arc until there is progress. */
export function CircularProgress({
  percent,
  className,
}: {
  percent: number;
  className?: string;
}) {
  const shown = percent > 0 ? Math.min(100, percent) : 25;
  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={cn(
        "size-5 text-[#8b5cf6]",
        percent > 0 ? "-rotate-90" : "animate-spin",
        className,
      )}
      aria-hidden="true"
    >
      <circle {...RING} className="opacity-20" />
      <circle
        {...RING}
        strokeLinecap="round"
        strokeDasharray={LENGTH}
        strokeDashoffset={LENGTH * (1 - shown / 100)}
        className="transition-[stroke-dashoffset] duration-300"
      />
    </svg>
  );
}
