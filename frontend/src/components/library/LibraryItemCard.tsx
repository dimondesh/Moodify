import { Link } from "react-router-dom";
import { Download } from "lucide-react";
import { CoverImage } from "@/components/CoverImage";
import UniversalPlayButton from "@/layout/UniversalPlayButton";
import { CDN_DEFAULT_ARTIST_IMAGE } from "@/lib/cdn";
import { cn } from "@/lib/utils";
import type { LibraryItemDisplay } from "@/lib/libraryDisplay";
import type { LibraryItem } from "@moodify/shared/types";

interface LibraryItemCardProps {
  item: LibraryItem;
  display: LibraryItemDisplay;
  isDownloaded: boolean;
  variant: "sidebar" | "page";
  showPlayButton?: boolean;
  /** As on the cards of the pages; the narrow sidebar has a smaller one. */
  largePlayButton?: boolean;
}

export function LibraryItemCard({
  item,
  display,
  isDownloaded: downloaded,
  variant,
  showPlayButton = false,
  largePlayButton = false,
}: LibraryItemCardProps) {
  const isSidebar = variant === "sidebar";

  const cover = (
    <div
      className={cn(
        "relative aspect-square w-full overflow-hidden",
        !isSidebar && "shadow-lg",
        item.type === "artist" ? "rounded-full" : "rounded-md",
      )}
    >
      <CoverImage
        entity={item}
        size="card"
        defaultUrl={
          item.type === "artist"
            ? CDN_DEFAULT_ARTIST_IMAGE
            : display.coverDefault
        }
        alt={item.title}
        className={cn(
          "absolute inset-0 w-full h-full object-cover",
          display.imageClass,
          !isSidebar && "transition-opacity duration-300",
          !isSidebar && showPlayButton && "group-hover:opacity-50",
        )}
      />
    </div>
  );

  if (isSidebar) {
    return (
      <Link
        to={display.linkPath}
        className="group flex min-w-0 flex-col gap-2 rounded-md p-2 cursor-pointer hover:bg-zinc-800/50"
      >
        <div className="relative">
          {cover}
          {showPlayButton && (
            <UniversalPlayButton
              entity={item}
              entityType={item.type as "album" | "playlist" | "artist"}
              className={cn(
                "absolute bottom-2 right-2 shadow-lg shadow-black/40",
                !largePlayButton && "w-10 h-10",
              )}
            />
          )}
        </div>
        <div className="min-w-0">
          <p className="truncate text-base leading-6 text-white">
            {item.title}
          </p>
          <div className="flex items-center gap-1.5">
            {downloaded && (
              <Download className="size-3 flex-shrink-0 text-primary" />
            )}
            <p className="truncate text-sm text-zinc-400">{display.subtitle}</p>
          </div>
        </div>
      </Link>
    );
  }

  return (
    <Link
      to={display.linkPath}
      className="hover:bg-zinc-800/50 rounded-md flex flex-col items-center text-center cursor-pointer relative bg-transparent p-2 transition-all group"
    >
      <div
        className={cn(
          "relative flex-shrink-0 mb-2 w-full",
          showPlayButton && "group",
        )}
      >
        {cover}
        {showPlayButton && (
          <>
            <div
              className="absolute inset-0 cursor-pointer"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const playButton =
                  e.currentTarget.parentElement?.querySelector("button");
                playButton?.click();
              }}
            />
            <UniversalPlayButton
              entity={item}
              entityType={item.type as "album" | "playlist" | "artist"}
              variant="overlay"
              className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2"
              size="sm"
            />
          </>
        )}
      </div>
      <div className="px-1 w-full">
        <p className="font-semibold truncate text-white text-sm">{item.title}</p>
        <div className="flex items-center justify-center gap-1.5">
          {downloaded && (
            <Download className="text-primary flex-shrink-0 size-3" />
          )}
          <p className="text-xs text-zinc-400 truncate">{display.subtitle}</p>
        </div>
      </div>
    </Link>
  );
}
