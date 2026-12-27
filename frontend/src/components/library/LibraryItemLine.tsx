import { Link } from "react-router-dom";
import { Download } from "lucide-react";
import type { LibraryItemDisplay } from "@/lib/libraryDisplay";
import type { LibraryItem } from "@moodify/shared/types";

/** One line of text without a cover, for the compact list. */
export function LibraryItemLine({
  item,
  display,
  isDownloaded,
}: {
  item: LibraryItem;
  display: LibraryItemDisplay;
  isDownloaded: boolean;
}) {
  return (
    <Link
      to={display.linkPath}
      className="flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm hover:bg-zinc-800/50"
    >
      {isDownloaded && (
        <Download className="size-3 flex-shrink-0 text-primary" />
      )}
      <p className="truncate text-zinc-400">
        <span className="text-white">{item.title}</span> • {display.subtitle}
      </p>
    </Link>
  );
}
