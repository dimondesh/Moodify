/**
 * Dev-only check of the playlist mutations against the API the app points at,
 * as the signed-in user: creates a private playlist, edits it with a cover,
 * adds and removes a song, then deletes it. Run with the dev screen flag:
 *   defaults write com.moodify.mobile moodifyDevScreen -string "t1|/|noseed,playlistcrud"
 * Results go to the log and to scripts/autotest-log.mjs.
 */
import { fetchOwnedPlaylists, fetchPlaylistById, updatePlaylistApi } from '@moodify/shared/api/playlists';
import type { Song } from '@moodify/shared/types';
import { http } from '@/lib/api';
import { DEFAULT_USER_IMAGES } from '@/lib/cdn';
import { addSongToPlaylist, deletePlaylist, quickCreatePlaylist, removeSongFromPlaylist } from '@/lib/playlists';

export async function runPlaylistAutotest(runId: string) {
  let failed = 0;
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} ${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  };

  let id: string | null = null;
  try {
    id = await quickCreatePlaylist();
    if (!id) return report('create', false);
    const created = await fetchPlaylistById(id);
    report('create', !created.isPublic, created.title);

    const renamed = await updatePlaylistApi(id, 'Autotest', 'temporary', false);
    report('edit without cover', renamed.title === 'Autotest');

    // A remote uri stands in for a picked photo: React Native uploads either.
    const updated = await updatePlaylistApi(id, 'Autotest', 'temporary', false, {
      uri: DEFAULT_USER_IMAGES[0].url,
      name: 'cover.png',
      type: 'image/png',
    });
    report(
      'edit + cover upload',
      updated.title === 'Autotest' && !/default-song-cover/.test(updated.images?.[0]?.url ?? ''),
      updated.images?.[0]?.url.slice(-40),
    );

    const [song] = (await http.get<Song[]>('/songs/trending')).data;
    await addSongToPlaylist(id, song._id);
    report('add song', (await fetchPlaylistById(id)).songs.some((s) => s._id === song._id));
    await removeSongFromPlaylist(id, song._id);
    report('remove song', (await fetchPlaylistById(id)).songs.length === 0);

    const plain = await updatePlaylistApi(id, 'Autotest', '', false, null, true);
    report('remove cover', /default-song-cover/.test(plain.images?.[0]?.url ?? ''));
  } catch (e) {
    const body = (e as { response?: { data?: unknown } }).response?.data;
    report('error', false, `${e} ${JSON.stringify(body ?? '')}`);
  } finally {
    if (id) {
      await deletePlaylist(id, () => {});
      const left = await fetchOwnedPlaylists().catch(() => null);
      report('delete', Boolean(left && !left.some((p) => p._id === id)));
    }
    report('done', failed === 0, `${failed} failed`);
  }
}
