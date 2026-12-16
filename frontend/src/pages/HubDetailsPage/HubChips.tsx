import { cn } from "@/lib/utils";

interface HubChipsProps {
  /** Visible name of the facet. */
  label?: string;
  allLabel: string;
  chips: { value: string; label: string; disabled: boolean }[];
  selected: string | null;
  onSelect: (value: string | null) => void;
}

/** One row of filter chips; tapping the selected one clears it. */
const HubChips = ({
  label,
  allLabel,
  chips,
  selected,
  onSelect,
}: HubChipsProps) => {
  if (!chips.length) return null;

  const items = [{ value: null, label: allLabel, disabled: false }, ...chips];

  return (
    <div
      role="group"
      aria-label={label ?? allLabel}
      // Scrolls under a finger; wraps where a mouse could not reach the end.
      className="flex items-center gap-2 overflow-x-auto hide-scrollbar sm:flex-wrap"
    >
      {label && (
        <span className="shrink-0 text-sm text-white">{label}</span>
      )}
      {items.map((chip) => {
        const active = chip.value === selected;
        return (
          <button
            key={chip.value ?? ""}
            type="button"
            aria-pressed={active}
            // The chosen chip stays clickable even if it has become empty.
            disabled={chip.disabled && !active}
            onClick={() => onSelect(active ? null : chip.value)}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none",
              active
                ? "bg-white text-black"
                : "bg-black/30 text-white hover:bg-black/50",
            )}
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );
};

export default HubChips;
