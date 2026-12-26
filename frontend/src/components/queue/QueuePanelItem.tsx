import type { MouseEvent, SyntheticEvent } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn, getArtistNames } from "@/lib/utils";
import { CoverImage } from "@/components/CoverImage";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import type { Song } from "@moodify/shared/types";
import { JamAddedBy } from "@/components/jam/JamAddedBy";
import { PlayingIndicator } from "@/components/queue/PlayingIndicator";
import SongOptionsMenu from "@/components/SongOptionsMenu";

interface QueuePanelItemProps {
  song: Song;
  isCurrent?: boolean;
  onPlay: (song: Song, e: MouseEvent) => void;
  onRemove: (songId: string, e: MouseEvent) => void;
}

function QueuePanelItem({
  song,
  isCurrent = false,
  onPlay,
  onRemove,
  isDragging = false,
  ...rootProps
}: QueuePanelItemProps &
  Omit<React.ComponentProps<"div">, "onPlay"> & { isDragging?: boolean }) {
  const handlePlay = (e: MouseEvent) => {
    e.stopPropagation();
    onPlay(song, e);
  };

  return (
    <div
      {...rootProps}
      className={cn(
        "group flex cursor-default items-center gap-2 px-3 py-2 hover:bg-zinc-800/50",
        isCurrent && "bg-[#8b5cf6]/20",
        isDragging && "opacity-50",
      )}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        handlePlay(e);
      }}
    >
      <button
        type="button"
        className="relative flex-shrink-0 cursor-pointer rounded-md"
        onClick={handlePlay}
        aria-label={song.title}
      >
        <CoverImage
          entity={song}
          size="thumb"
          defaultUrl={CDN_DEFAULT_ALBUM_COVER}
          alt={song.title}
          className="size-8 object-cover rounded-md"
        />
      </button>

      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate text-sm font-medium",
            isCurrent ? "text-[#8b5cf6]" : "text-white",
          )}
        >
          {isCurrent && <PlayingIndicator />}
          {song.title}
        </div>
        <div className="truncate text-xs text-gray-400">
          {getArtistNames(Array.isArray(song.artist) ? song.artist : [], [])}
        <JamAddedBy song={song} />
        </div>
      </div>

      <SongOptionsMenu
        song={song}
        context="album"
        variant="dropdown"
        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        onRemoveFromQueue={
          isCurrent
            ? undefined
            : () =>
                onRemove(song._id, { stopPropagation: () => {} } as MouseEvent)
        }
      />
    </div>
  );
}

export const QueuePanelCurrentItem = (
  props: Omit<QueuePanelItemProps, "isCurrent">,
) => <QueuePanelItem {...props} isCurrent />;

/** The whole row drags; it takes no keyboard focus, so Space keeps pausing music. */
export function SortableQueuePanelItem(
  props: Omit<QueuePanelItemProps, "isCurrent">,
) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.song._id });

  // React also sends here what happens in the row's menu, drawn outside the row.
  const startDrag = (name: "onPointerDown" | "onTouchStart") =>
    (event: SyntheticEvent<HTMLDivElement>) => {
      if (event.currentTarget.contains(event.target as Node)) {
        listeners?.[name]?.(event);
      }
    };

  return (
    <QueuePanelItem
      {...props}
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      isDragging={isDragging}
      onPointerDown={startDrag("onPointerDown")}
      onTouchStart={startDrag("onTouchStart")}
    />
  );
}
