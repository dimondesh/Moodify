/** "Not interested" / "hide from this mix", with undo in the toast (web: lib/trackFeedback). */
import { removeTrackFeedback, sendTrackFeedback, type TrackFeedback } from '@moodify/shared/api/music';
import { isAffectedByFeedback, withoutFeedbackSong } from '@moodify/shared/lib/trackFeedback';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { removeFromDownloads } from '@/offline/useOfflineStore';
import { toast } from '@/stores/useToastStore';

const PLAYLISTS = { queryKey: ['playlists'] };

const failed = () => toast.error(i18n.t('songFeedback.error'));

export async function giveTrackFeedback(songId: string, feedback: TrackFeedback) {
  try {
    await sendTrackFeedback(songId, feedback);
  } catch {
    failed();
    return;
  }
  // Downloaded copies are read instead of the server, so they need the change too.
  const restoreDownloads = removeFromDownloads(songId, (p) => isAffectedByFeedback(p, songId, feedback));
  queryClient.setQueriesData(PLAYLISTS, (data: unknown) => withoutFeedbackSong(data, songId, feedback));
  toast.show(i18n.t(feedback.kind === 'hide' ? 'songFeedback.hidden' : 'songFeedback.disliked'), {
    label: i18n.t('songFeedback.undo'),
    run: () =>
      void removeTrackFeedback(songId, feedback)
        .then(() => {
          restoreDownloads();
          return queryClient.invalidateQueries(PLAYLISTS);
        })
        .catch(failed),
  });
}
