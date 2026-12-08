import type { ReactNode } from "react";
import type { ImageVariant } from "@moodify/shared/types";
import { CoverImage } from "@/components/CoverImage";
import { cn } from "@/lib/utils";

/**
 * Large cover card: the top search result and the profile's top track.
 * `action` is usually `<UniversalPlayButton variant="plain" />`.
 */
const HeroCard = ({
  entity,
  defaultUrl,
  round,
  accent,
  onClick,
  action,
  className,
  children,
}: {
  entity: { images?: ImageVariant[] };
  defaultUrl: string;
  /** Artists get a round cover. */
  round?: boolean;
  /** `#rrggbb` filling the card. */
  accent: string;
  onClick: () => void;
  action?: ReactNode;
  className?: string;
  /** The text beside the cover. */
  children: ReactNode;
}) => (
  // Not a <button>: the action inside is one.
  <div
    role="button"
    tabIndex={0}
    onClick={onClick}
    onKeyDown={(e) => {
      if (e.key !== "Enter" || e.target !== e.currentTarget) return;
      onClick();
    }}
    className={cn(
      "group flex w-full min-w-0 cursor-pointer items-center gap-4 rounded-xl p-3 sm:p-4 text-left transition-[filter] hover:brightness-125",
      className,
    )}
    // As muted as the player's background.
    style={{ backgroundColor: `${accent}73` }}
  >
    <CoverImage
      entity={entity}
      size="card"
      defaultUrl={defaultUrl}
      alt=""
      className={cn(
        "size-24 sm:size-32 xl:size-44 shrink-0 object-cover shadow-lg",
        round ? "rounded-full" : "rounded-lg",
      )}
    />
    <div className="min-w-0 flex-1">{children}</div>
    {action}
  </div>
);

export default HeroCard;
