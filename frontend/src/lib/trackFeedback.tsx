import toast from "react-hot-toast";
import { removeTrackFeedback, sendTrackFeedback, type TrackFeedback } from "@moodify/shared/api/music";
import { isAffectedByFeedback, withoutFeedbackSong } from "@moodify/shared/lib/trackFeedback";
import i18n from "@/lib/i18n";
import { queryClient } from "@/lib/queryClient";
import { getAllUserPlaylists } from "@/lib/offline-db";
import { useAuthStore } from "@/stores/useAuthStore";
import { useOfflineStore } from "@/stores/useOfflineStore";

const PLAYLISTS = { queryKey: ["playlists"] };

const refresh = () => queryClient.invalidateQueries(PLAYLISTS);
const failed = () => toast.error(i18n.t("songFeedback.error"));

/** Downloaded copies are read instead of the server, so they need the change too. */
async function downloadedWith(songId: string, feedback: TrackFeedback) {
  const userId = useAuthStore.getState().user?.id;
  if (!userId) return [];
  const playlists = await getAllUserPlaylists(userId);
  return playlists.filter((p) => isAffectedByFeedback(p, songId, feedback)).map((p) => p._id);
}

async function updateDownloads(playlistIds: string[]) {
  const { updateDownloadedPlaylist } = useOfflineStore.getState().actions;
  for (const id of playlistIds) await updateDownloadedPlaylist(id, { silent: true });
}

/** "Not interested" / "hide from this mix", with undo in the toast. */
export async function giveTrackFeedback(songId: string, feedback: TrackFeedback) {
  try {
    await sendTrackFeedback(songId, feedback);
  } catch {
    failed();
    return;
  }
  // Read before the copies change: undo needs the same ones.
  const downloaded = await downloadedWith(songId, feedback);
  await updateDownloads(downloaded);
  queryClient.setQueriesData(PLAYLISTS, (data: unknown) => withoutFeedbackSong(data, songId, feedback));

  const undo = async (toastId: string) => {
    toast.dismiss(toastId);
    try {
      await removeTrackFeedback(songId, feedback);
      await updateDownloads(downloaded);
      await refresh();
    } catch {
      failed();
    }
  };

  toast(
    (current) => (
      <span className="flex items-center gap-3">
        {i18n.t(feedback.kind === "hide" ? "songFeedback.hidden" : "songFeedback.disliked")}
        <button
          type="button"
          className="shrink-0 font-semibold text-[#8b5cf6]"
          onClick={() => void undo(current.id)}
        >
          {i18n.t("songFeedback.undo")}
        </button>
      </span>
    ),
    { duration: 6000 },
  );
}
