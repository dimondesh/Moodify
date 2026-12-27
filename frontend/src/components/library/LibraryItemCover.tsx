import { Link } from "react-router-dom";
import { CoverImage } from "@/components/CoverImage";
import { Tooltip } from "@/components/ui/tooltip";
import { CDN_DEFAULT_ARTIST_IMAGE } from "@/lib/cdn";
import { cn } from "@/lib/utils";
import type { LibraryItemDisplay } from "@/lib/libraryDisplay";
import type { LibraryItem } from "@moodify/shared/types";

/** Only the cover; the title is in the tooltip. */
export function LibraryItemCover({
  item,
  display,
  className,
  tooltipSide,
}: {
  item: LibraryItem;
  display: LibraryItemDisplay;
  className?: string;
  tooltipSide?: "top" | "right";
}) {
  return (
    <Tooltip
      side={tooltipSide}
      triggerClassName={className}
      content={
        <>
          <p className="text-sm">{item.title}</p>
          <p className="text-zinc-400">{display.subtitle}</p>
        </>
      }
    >
      <Link
        to={display.linkPath}
        aria-label={item.title}
        className="block w-full rounded-md p-1 hover:bg-zinc-800/50"
      >
        <CoverImage
          entity={item}
          size="thumb"
          defaultUrl={
            item.type === "artist"
              ? CDN_DEFAULT_ARTIST_IMAGE
              : display.coverDefault
          }
          alt=""
          className={cn("aspect-square w-full object-cover", display.imageClass)}
        />
      </Link>
    </Tooltip>
  );
}
