import React from "react";
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
  type SensorDescriptor,
  type SensorOptions,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useTranslation } from "react-i18next";
import type { Song } from "@moodify/shared/types";
import type { QueueSections } from "@moodify/shared/lib/queueDisplay";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  SortableQueueItem,
  QueueCurrentItem,
} from "@/components/queue/SortableQueueItem";
import {
  QueuePanelCurrentItem,
  SortableQueuePanelItem,
} from "@/components/queue/QueuePanelItem";

// dnd-kit's default (20% edge zone, ~2000px/s) makes the list fly past on a
// phone, where the drawer's bottom edge is the screen edge.
const DRAWER_AUTO_SCROLL = { acceleration: 2, threshold: { x: 0, y: 0.12 } };

interface QueueListProps {
  sections: QueueSections;
  upcomingLabel: string;
  /** The right panel or the mobile drawer. */
  variant: "panel" | "drawer";
  sensors: SensorDescriptor<SensorOptions>[];
  onDragEnd: (event: DragEndEvent) => void;
  onRemoveSong: (songId: string, e: React.MouseEvent) => void;
  onPlaySong: (song: Song, e: React.MouseEvent) => void;
  onClearUserQueue?: () => void;
}

function QueueSectionHeader({
  title,
  action,
  className,
}: {
  title: string;
  className: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-zinc-800/80 px-3 py-1.5 backdrop-blur-sm",
        className,
      )}
    >
      <h4 className="min-w-0 truncate text-xs font-semibold uppercase tracking-wide text-zinc-400">
        {title}
      </h4>
      {action}
    </div>
  );
}

function ClearUserQueueButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-auto shrink-0 px-1 py-0 text-xs font-semibold uppercase tracking-wide text-zinc-400 hover:bg-transparent hover:text-white"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {t("player.queue.clear")}
    </Button>
  );
}

export function QueueList({
  sections,
  upcomingLabel,
  variant,
  sensors,
  onDragEnd,
  onRemoveSong,
  onPlaySong,
  onClearUserQueue,
}: QueueListProps) {
  const { t } = useTranslation();
  const { current, userAdded, upcoming } = sections;
  const inPanel = variant === "panel";
  const Item = inPanel ? SortableQueuePanelItem : SortableQueueItem;
  const actions = { onRemove: onRemoveSong, onPlay: onPlaySong };
  const headerClassName = inPanel ? "bg-[#0f0f0f]/95" : "bg-zinc-900/95";
  const draggableSongs = [...userAdded, ...upcoming];

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      autoScroll={inPanel ? undefined : DRAWER_AUTO_SCROLL}
    >
      {current && (
        <>
          <QueueSectionHeader
            className={headerClassName}
            title={t("player.queue.nowPlaying")}
          />
          {inPanel ? (
            <QueuePanelCurrentItem song={current} {...actions} />
          ) : (
            <QueueCurrentItem song={current} {...actions} />
          )}
        </>
      )}

      {(userAdded.length > 0 || upcoming.length > 0) && (
        <SortableContext
          items={draggableSongs.map((song) => song._id)}
          strategy={verticalListSortingStrategy}
        >
          {userAdded.length > 0 && (
            <>
              <QueueSectionHeader
                className={headerClassName}
                title={t("player.queue.nextInQueue")}
                action={
                  onClearUserQueue ? (
                    <ClearUserQueueButton onClick={onClearUserQueue} />
                  ) : undefined
                }
              />
              {userAdded.map((song) => (
                <Item key={song._id} song={song} {...actions} />
              ))}
            </>
          )}

          {upcoming.length > 0 && (
            <>
              <QueueSectionHeader
                className={headerClassName}
                title={upcomingLabel}
              />
              {upcoming.map((song) => (
                <Item key={song._id} song={song} {...actions} />
              ))}
            </>
          )}
        </SortableContext>
      )}
    </DndContext>
  );
}
