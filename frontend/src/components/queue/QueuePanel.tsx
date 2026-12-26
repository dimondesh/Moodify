import { useTranslation } from "react-i18next";
import { JamSection } from "@/components/jam/JamSection";
import { QueueList } from "@/components/queue/QueueList";
import { useQueueList } from "@/hooks/useQueueList";

/** The queue in the right panel. */
export function QueuePanel() {
  const { t } = useTranslation();
  const {
    queueSections,
    displaySongs,
    upcomingLabel,
    sensors,
    onDragEnd,
    onRemoveSong,
    onPlaySong,
    onClearUserQueue,
  } = useQueueList();

  return (
    <div className="h-full overflow-y-auto overscroll-contain pb-4 hide-scrollbar">
      <JamSection />
      {displaySongs.length === 0 ? (
        <p className="p-4 text-center text-sm text-zinc-400">
          {t("player.queue.empty")}
        </p>
      ) : (
        <QueueList
          sections={queueSections}
          upcomingLabel={upcomingLabel}
          variant="panel"
          sensors={sensors}
          onDragEnd={onDragEnd}
          onRemoveSong={onRemoveSong}
          onPlaySong={onPlaySong}
          onClearUserQueue={onClearUserQueue}
        />
      )}
    </div>
  );
}
