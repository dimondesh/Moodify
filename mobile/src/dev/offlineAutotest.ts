/**
 * Dev-only check of the downloads and offline mode (phase 5) against the API the
 * app points at, as the signed-in user. "Offline" is forced inside the app
 * (the simulator shares the Mac's network). Removes what it downloads, unless
 * `keep`. Run with the dev screen flag:
 *   defaults write com.moodify.mobile moodifyDevScreen -string "o1|/|noseed,offline"
 * Results go to the log and to scripts/autotest-log.mjs.
 */
import { fetchAlbumById, fetchEntitySongsForPlay, fetchSongById } from '@moodify/shared/api/music';
import { fetchPlaylistById } from '@moodify/shared/api/playlists';
import type { Album, Song } from '@moodify/shared/types';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { http } from '@/lib/api';
import { IMAGE_SIZES, pickImageUrl } from '@/lib/images';
import { albumPlaybackContext } from '@/lib/play';
import { addSongToPlaylist, deletePlaylist, quickCreatePlaylist } from '@/lib/playlists';
import { hasFile, localPath } from '@/offline/db';
import { forceOffline } from '@/offline/network';
import {
  cancelDownload,
  downloadItem,
  refreshIfChanged,
  removeDownload,
  setDownloadInstrumentals,
  useOfflineStore,
} from '@/offline/useOfflineStore';
import { usePlayerStore } from '@/player/usePlayerStore';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (!check() && Date.now() < until) await sleep(200);
  return check();
}

export async function runOfflineAutotest(runId: string, keep: boolean) {
  let failed = 0;
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} ${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    send(line);
  };
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = send;

  const offline = useOfflineStore.getState;
  const player = usePlayerStore.getState;
  const engine = getAudioEngine();
  const idle = (id: string) => !offline().jobs[id];
  const created: string[] = [];
  let playlistId: string | null = null;

  try {
    const trending = (await http.get<Song[]>('/songs/trending')).data;
    const albumIds = [...new Set(trending.map((s) => String(s.albumId)).filter((id) => id.length > 10))];
    const albums: Album[] = [];
    for (const id of albumIds.slice(0, 12)) {
      const album = await fetchAlbumById(id);
      if (!offline().downloadedItemIds.has(id)) albums.push(album);
      if (albums.length >= 6 && albums.some((a) => a.songs.length >= 2)) break;
    }
    // The smallest with two tracks (auto-advance), and two others.
    albums.sort((a, b) => a.songs.length - b.songs.length);
    const main = albums.find((a) => a.songs.length >= 2) ?? albums[0];
    const [other, third] = albums.filter((a) => a !== main);
    const before = offline().usedBytes;

    setDownloadInstrumentals(true);

    // --- download ---
    downloadItem(main._id, 'albums', main.title);
    created.push(main._id);
    let top = 0;
    await waitFor(() => {
      top = Math.max(top, offline().jobs[main._id]?.progress ?? 0);
      return idle(main._id);
    }, 180_000);
    const stored = offline().items.find((i) => i._id === main._id);
    report(
      'download album',
      Boolean(stored) && stored!.songs.every((s) => s.audioUrl && hasFile(s.audioUrl)),
      `"${main.title}" ${main.songs.length} songs, ${((offline().usedBytes - before) / 1e6).toFixed(1)} MB, progress ${top}`,
    );
    const stem = stored?.songs.find((s) => s.instrumentalAudioUrl);
    report('instrumentals', !stem || hasFile(stem.instrumentalAudioUrl!), stem ? 'downloaded' : 'album has none');

    // --- cancel ---
    const size = offline().usedBytes;
    downloadItem(other._id, 'albums', other.title);
    await waitFor(() => (offline().jobs[other._id]?.progress ?? 0) > 3, 30_000);
    cancelDownload(other._id);
    await sleep(3000);
    report(
      'cancel',
      !offline().downloadedItemIds.has(other._id) && idle(other._id) && offline().usedBytes === size,
      `bytes ${offline().usedBytes} vs ${size}`,
    );

    // --- offline ---
    const stranger = await fetchSongById(third.songs[0]._id);
    player().clearQueue();
    forceOffline(true);
    const local = await fetchAlbumById(main._id);
    report('offline album page', local.songs.length === main.songs.length, local.title);
    report('offline play button', (await fetchEntitySongsForPlay('album', main._id)).length === main.songs.length);
    const missing = await fetchAlbumById(third._id).then(() => false, () => true);
    report('offline other album unavailable', missing);
    const cover = pickImageUrl(local.images, IMAGE_SIZES.large);
    report('offline cover', Boolean(cover?.startsWith('file://')), cover?.slice(-28));

    await player().playAlbum(local.songs, 0, albumPlaybackContext(local));
    await waitFor(() => engine.snapshot().position > 1.5, 10_000);
    const snap = engine.snapshot();
    report(
      'offline playback from file',
      snap.state === 'playing' && Boolean(snap.source?.startsWith('/')) && snap.position > 1.5,
      `pos ${snap.position.toFixed(1)}/${snap.duration.toFixed(1)}`,
    );
    player().seekToTime(snap.duration - 4);
    const first = player().currentSong?._id;
    if (local.songs.length > 1) {
      const moved = await waitFor(() => player().currentSong?._id !== first, 15_000);
      await waitFor(() => engine.snapshot().position > 1, 5000);
      report(
        'offline auto-advance',
        moved && Boolean(engine.snapshot().source?.startsWith('/')) && engine.snapshot().state === 'playing',
        player().currentSong?.title,
      );
    }
    const at = local.songs.findIndex((song) => song.instrumentalAudioUrl);
    if (at >= 0) {
      await player().playAlbum(local.songs, at, albumPlaybackContext(local));
      await waitFor(() => engine.snapshot().position > 1, 8000);
      await player().toggleInstrumental();
      const url = local.songs[at].instrumentalAudioUrl!;
      const swapped = await waitFor(() => engine.snapshot().source === localPath(url), 8000);
      report('offline instrumental', swapped, `pos ${engine.snapshot().position.toFixed(1)}`);
      await player().toggleInstrumental();
    }

    // Never downloaded but known from online (cached pages): stops, no streaming.
    await player().playAlbum([stranger], 0);
    const stopped = await waitFor(() => !player().isPlaying, 8000);
    report('offline missing song stops', stopped && engine.snapshot().source === null);
    player().clearQueue();

    // --- waits for the network ---
    downloadItem(third._id, 'albums', third.title);
    created.push(third._id);
    await sleep(1500);
    report('queued while offline', offline().jobs[third._id]?.active === false);
    forceOffline(false);
    await waitFor(() => idle(third._id), 180_000);
    report('resumes online', offline().downloadedItemIds.has(third._id));
    removeDownload(third._id);
    report('remove', !offline().downloadedItemIds.has(third._id) && offline().usedBytes === size);

    // --- instrumentals off ---
    // The first album is the one with an instrumental: download it anew.
    removeDownload(main._id);
    setDownloadInstrumentals(false);
    downloadItem(main._id, 'albums', main.title);
    created.push(main._id);
    await waitFor(() => idle(main._id), 180_000);
    const bare = offline().items.find((i) => i._id === main._id);
    const stems = bare?.songs.filter((s) => s.instrumentalAudioUrl) ?? [];
    report(
      'setting off: no instrumentals',
      stems.length > 0 && stems.every((s) => !hasFile(s.instrumentalAudioUrl!)),
      `${stems.length} stems on the server`,
    );
    if (bare && stems.length) {
      forceOffline(true);
      await player().playAlbum(bare.songs, bare.songs.indexOf(stems[0]));
      await waitFor(() => engine.snapshot().position > 1, 8000);
      await player().toggleInstrumental();
      report('setting off: no instrumental offline', !player().instrumentalMode);
      player().clearQueue();
      forceOffline(false);
      await sleep(4000);
    }
    removeDownload(main._id);
    setDownloadInstrumentals(true);

    // --- downloaded playlist follows the server ---
    playlistId = await quickCreatePlaylist();
    if (!playlistId) throw new Error('no playlist');
    created.push(playlistId);
    await addSongToPlaylist(playlistId, main.songs[0]._id);
    downloadItem(playlistId, 'playlists', 'Autotest');
    await waitFor(() => idle(playlistId!), 60_000);
    await addSongToPlaylist(playlistId, stranger._id);
    refreshIfChanged(await fetchPlaylistById(playlistId));
    await waitFor(() => idle(playlistId!), 60_000);
    report('playlist re-download', offline().items.find((i) => i._id === playlistId)?.songs.length === 2);
    await deletePlaylist(playlistId, () => {});
    report('delete playlist drops download', !offline().downloadedItemIds.has(playlistId));
    playlistId = null;
  } catch (e) {
    report('error', false, String(e));
  } finally {
    forceOffline(false);
    setDownloadInstrumentals(true);
    if (playlistId) await deletePlaylist(playlistId, () => {});
    player().clearQueue();
    if (!keep) created.forEach((id) => removeDownload(id));
    report('done', failed === 0, `${failed} failed`);
  }
}
