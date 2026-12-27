import { useTranslation } from "react-i18next";
import { isInJam } from "@moodify/shared/player/jam";
import type { Song } from "@moodify/shared/types";
import { useJamStore } from "@/stores/useJamStore";

/** Under the artists in the queue: who added the song to the Jam. */
export function JamAddedBy({ song }: { song: Song }) {
  const { t } = useTranslation();
  const inJam = useJamStore(isInJam);
  if (!inJam || !song.jamAddedBy) return null;
  return (
    <span className="block truncate text-violet-400">
      {t("jam.addedBy", { name: song.jamAddedBy.name })}
    </span>
  );
}
