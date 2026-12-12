/**
 * Dev-only self-check of the phase 2 player on real CDN tracks, without UI:
 * drives the player store (as the screens do) and reads the engine.
 *
 *   xcrun simctl spawn booted defaults write com.moodify.mobile moodifyPlayerAutotest -string run1
 *   node scripts/autotest-log.mjs          # collects the lines (port 8099)
 *   xcrun simctl terminate booted com.moodify.mobile; xcrun simctl launch booted com.moodify.mobile
 *
 * Each new value runs once. Lines: `[player] AUTOTEST <step> PASS|FAIL|SKIP …`,
 * also POSTed to http://localhost:8099/autotest-log. Needs no sign-in (public
 * endpoints); listen recording needs an account and is skipped when signed out.
 */
import { Settings } from 'react-native';
import { router, type Href } from 'expo-router';
import { fetchHomeBootstrap } from '@moodify/shared/api/home';
import { fetchOwnedPlaylists } from '@moodify/shared/api/playlists';
import type { DisplayItem, Song } from '@moodify/shared/types';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { http } from '@/lib/api';
import i18n from '@/lib/i18n';
import { openAllSongs, openList } from '@/lib/navigation';
import { kvStorage } from '@/lib/storage';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { forceOffline } from '@/offline/network';
import { downloadItem } from '@/offline/useOfflineStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { openSongOptions } from '@/stores/useSongSheetStore';
import { useChatStore } from '@/stores/useChatStore';
import { openDrawer } from '@/stores/useDrawerStore';
import { runAccountAutotest } from './accountAutotest';
import { runPlaylistAutotest } from './playlistAutotest';
import { runOfflineAutotest } from './offlineAutotest';
import { runFxAutotest } from './fxAutotest';
import { runAlbumGaplessAutotest, runCrossfadeAutotest } from './crossfadeAutotest';
import { runSlowNetAutotest } from './slowNetAutotest';
import { runStretchAutotest, runStretchDemo, runStretchSeekCheck } from './stretchAutotest';
import { runAutoMixAutotest, runAutoMixDemo } from './automixAutotest';
import { runClickAutotest, runSkipLatencyAutotest } from './clickAutotest';
import { equalizerPresets } from '@moodify/shared/lib/audioEffects';
import { PLAYBACK_RATE_PRESETS } from '@moodify/shared/lib/playbackRate';

const FLAG = 'moodifyPlayerAutotest';
const DONE_KEY = 'moodify-dev-player-autotest-done';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, timeoutMs: number, stepMs = 100): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return true;
    await sleep(stepMs);
  }
  return check();
}

const SCREEN_FLAG = 'moodifyDevScreen';
const SCREEN_DONE_KEY = 'moodify-dev-screen-done';

/**
 * Screenshot helper: `<id>|<route>|<variants>` seeds the queue from public songs
 * and opens the route. Variants, comma-separated: long, nocover, noseed (leave the
 * player alone), sheet | sheetpl (song options
 * of the current song, plain or as from an own playlist), seek (to 0:45), playlistcrud (see
 * playlistAutotest.ts), fx | fx,cpu (fxAutotest.ts), xfade | gapless=<albumId> (crossfadeAutotest.ts), clicks | latency (clickAutotest.ts), slownet (slowNetAutotest.ts), stretch[,cpu] | stretchdemo | stretchseek (stretchAutotest.ts), automix[=up] | automixdemo[=<idA>+<idB>] (automixAutotest.ts), audio (all audio suites in one launch), fxdemo (EQ and reverb on), offline (see offlineAutotest.ts; with keep), forceoffline, download, pause, ru | en | uk. `drawer` opens the account menu, `:me` and `:owned` in the route become the
 * user's and their first playlist's id; `showall` and `allsongs` open those
 * pages with home feed data. 3c: `account` (see accountAutotest.ts), onboarding
 * (show it without submitting), `:friend` is the first mutual follow, `chatdemo`
 * fills the chat screens with made-up friends (local state only). E.g.
 *   defaults write com.moodify.mobile moodifyDevScreen -string "a1|/player|long,ru"
 */
async function openDevScreen(value: string) {
  const [id = '', route = '/', list = ''] = value.split('|');
  const variants = list.split(',');
  await sleep(1500);
  // `moodifyDevLogin` = "email|password": signs a fresh simulator in.
  const login = (Settings.get('moodifyDevLogin') as string | undefined)?.split('|');
  if (login && useAuthStore.getState().status === 'signedOut') {
    await useAuthStore.getState().loginWithPassword(login[0], login[1]);
    await sleep(1500);
  }
  const language = variants.find((v) => v === 'ru' || v === 'en' || v === 'uk');
  if (language) await i18n.changeLanguage(language);
  if (!variants.includes('noseed')) {
    const seed = (await http.get<Song[]>('/songs/trending')).data;
    const radio = seed[0] ? (await http.get<Song[]>(`/songs/${seed[0]._id}/radio`)).data : [];
    const songs = [...seed, ...radio].slice(0, 8);
    const store = usePlayerStore.getState;
    await store().playAlbum(songs, 0, { type: 'playlist', entityId: 'dev', entityTitle: 'Dev Mix' });
    store().addToQueueNext(songs[3]);
    await sleep(800);
    if (store().isPlaying) store().togglePlay();
    const current = store().currentSong;
    if (current && variants.includes('long')) {
      usePlayerStore.setState({
        currentSong: {
          ...current,
          title: 'A Very Long Song Title That Does Not Fit On One Line (Extended Remix)',
          artist: [...current.artist, ...current.artist, ...current.artist],
        },
      });
    }
    if (current && variants.includes('nocover')) {
      usePlayerStore.setState({ currentSong: { ...current, images: [], coverAccentHex: null } });
    }
  }
  if (variants.includes('playlistcrud')) await runPlaylistAutotest(id);
  if (variants.includes('account')) await runAccountAutotest(id);
  if (variants.includes('offline')) await runOfflineAutotest(id, variants.includes('keep'));
  if (variants.includes('fx')) void runFxAutotest(id, variants.includes('cpu'));
  if (variants.includes('xfade')) void runCrossfadeAutotest(id);
  // All audio suites in one launch: `<id>|/|audio` (wait with
  // `node scripts/autotest-log.mjs 8099 <id>`; each suite also reports its own done).
  if (variants.includes('audio')) void runAudioSuites(id);
  if (variants.includes('clicks')) void runClickAutotest(id);
  if (variants.includes('slownet')) void runSlowNetAutotest(id);
  if (variants.includes('latency')) void runSkipLatencyAutotest(id);
  if (variants.includes('stretch')) void runStretchAutotest(id, variants.includes('cpu'));
  if (variants.includes('stretchdemo')) void runStretchDemo(id);
  if (variants.includes('stretchseek')) void runStretchSeekCheck(id);
  if (variants.includes('automix') || variants.includes('automix=up')) {
    void runAutoMixAutotest(id, variants.includes('automix=up'));
  }
  const automixDemo = variants.find((v) => v === 'automixdemo' || v.startsWith('automixdemo='));
  if (automixDemo) void runAutoMixDemo(id, automixDemo.split('=')[1]?.replace('+', ','));
  const gapless = variants.find((v) => v.startsWith('gapless='));
  if (gapless) void runAlbumGaplessAutotest(id, gapless.slice('gapless='.length));
  if (variants.includes('fxdemo')) {
    const audio = useAudioSettingsStore.getState();
    audio.setEqualizerEnabled(true);
    audio.applyPreset(equalizerPresets.find((p) => p.name === 'rock')!);
    audio.setEqualizerGain('1000', -2.5);
    audio.setReverbEnabled(true);
    audio.setReverbMix(0.3);
    if (!usePlayerStore.getState().isPlaying) usePlayerStore.getState().togglePlay();
  }
  // For screenshots of the offline states.
  if (variants.includes('forceoffline')) forceOffline(true);
  if (variants.includes('onboarding')) {
    useAuthStore.getState().patchUser({ requiresOnboarding: true });
    return;
  }
  if (route === 'showall' || route === 'allsongs') {
    const items = (await fetchHomeBootstrap()).sections.flatMap((s) => s.items as DisplayItem[]);
    if (route === 'showall') {
      openList('Show all', items.filter((i) => i.itemType === 'artist' || i.itemType === 'album'));
    } else {
      openAllSongs('All songs', (await http.get<Song[]>('/songs/trending')).data);
    }
  } else if (route === 'drawer') {
    openDrawer();
  } else if (route !== '/') {
    const owned = route.includes(':owned') ? await fetchOwnedPlaylists() : [];
    if (route.includes(':friend')) await useChatStore.getState().fetchUsers();
    router.push(
      route
        .replace(':friend', useChatStore.getState().users[0]?._id ?? '')
        .replace(':me', useAuthStore.getState().user?.id ?? '')
        .replace(':owned', owned[0]?._id ?? '') as Href,
    );
  }
  // On an /album/<id> route: start its download (with forceoffline it waits).
  if (variants.includes('download')) {
    await sleep(1500);
    downloadItem(route.split('/')[2], 'albums', 'Album');
    // The page is loaded: the button shows the download waiting for the network.
    if (variants.includes('pause')) forceOffline(true);
  }
  if (variants.includes('chatdemo')) await fillChatDemo();
  const current = usePlayerStore.getState().currentSong;
  if (variants.includes('seek')) usePlayerStore.getState().seekToTime(45);
  if ((variants.includes('sheet') || variants.includes('sheetpl')) && current) {
    await sleep(1500);
    openSongOptions(current, variants.includes('sheetpl') ? 'dev' : undefined);
  }
}

/** Alive 2007: mixed as one continuous set, the user's gapless reference. */
const GAPLESS_ALBUM_ID = '6b19cc5a67f7d8b4dd3b9161';

async function runAudioSuites(id: string) {
  const started = Date.now();
  let failed = 0;
  failed += await runCrossfadeAutotest(`${id}.xfade`);
  failed += await runClickAutotest(`${id}.clicks`);
  failed += await runAlbumGaplessAutotest(`${id}.gapless`, GAPLESS_ALBUM_ID);
  failed += await runFxAutotest(`${id}.fx`, false);
  const line = `[player] AUTOTEST ${id} done ${failed === 0 ? 'PASS' : 'FAIL'} failed=${failed} in ${Math.round((Date.now() - started) / 1000)}s`;
  console.log(line);
  void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
}

/** After the screen has loaded its (empty) data, so this is what stays. */
async function fillChatDemo() {
  await sleep(2500);
  const [song] = (await http.get<Song[]>('/songs/trending')).data;
  const me = useAuthStore.getState().user?.id ?? '';
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const activity = {
    songId: song._id,
    songTitle: song.title,
    artists: song.artist.map((a) => ({ artistId: a._id, artistName: a.name })),
    albumId: song.albumId ?? '',
  };
  const friend = (id: string, fullName: string, minutes?: number) => ({
    _id: id,
    fullName,
    email: '',
    followers: [],
    followingUsers: [],
    followingArtists: [],
    ...(minutes ? { lastActivity: activity, lastActivityAt: at(minutes) } : null),
  });
  const message = (id: number, mine: boolean, content: string, share?: boolean) => ({
    _id: String(id),
    senderId: mine ? me : 'demo',
    receiverId: mine ? 'demo' : me,
    content,
    createdAt: at(30 - id),
    updatedAt: at(30 - id),
    type: share ? ('share' as const) : ('text' as const),
    isRead: mine && id < 3,
    shareDetails: share ? { entityType: 'song' as const, entityId: song._id } : undefined,
  });
  useChatStore.setState({
    users: [
      friend('demo', 'Alex'),
      friend('demo2', 'Очень длинное имя пользователя, которое не помещается', 25),
      friend('demo4', 'Kira'),
      friend('demo3', 'Marina', 190),
    ],
    usersError: false,
    onlineUsers: new Set(['demo', 'demo2', 'demo4']),
    userActivities: new Map([['demo', activity]]),
    unread: new Map([['demo2', 3]]),
    typing: new Set(['demo']),
    messages: [
      message(1, false, 'Привет! Слушала новый альбом?'),
      message(2, true, 'Да, весь вчера прослушал. Вот лучший трек оттуда, обязательно послушай до конца:'),
      message(3, true, '', true),
      message(4, false, 'Супер 🔥'),
    ],
    messagesLoading: false,
    messagesError: false,
  });
}

export function maybeRunPlayerAutotest() {
  if (!__DEV__) return;
  const screen = Settings.get(SCREEN_FLAG) as string | undefined;
  if (screen && kvStorage.getItem(SCREEN_DONE_KEY) !== screen) {
    kvStorage.setItem(SCREEN_DONE_KEY, screen);
    void openDevScreen(screen).catch((e) => console.warn('[dev] screen failed', e));
  }
  const runId = Settings.get(FLAG) as string | undefined;
  if (!runId || kvStorage.getItem(DONE_KEY) === runId) return;
  kvStorage.setItem(DONE_KEY, runId);
  void run(runId);
}

async function run(runId: string) {
  let pass = 0;
  let fail = 0;
  const report = (step: string, ok: boolean | 'skip', detail: string) => {
    const status = ok === 'skip' ? 'SKIP' : ok ? 'PASS' : 'FAIL';
    if (ok === true) pass++;
    if (ok === false) fail++;
    const line = `[player] AUTOTEST ${runId} ${step} ${status} ${detail}`;
    console.log(line);
    send(line);
  };
  const send = (line: string) =>
    fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = send;
  const store = usePlayerStore.getState;
  const engine = getAudioEngine();
  const snap = () => engine.snapshot();
  /** Position measured over `ms` against the audio clock (timers fire late). */
  const measureRate = async (ms: number) => {
    const p0 = snap().position;
    const c0 = engine.ctx.currentTime;
    await sleep(ms);
    return (snap().position - p0) / Math.max(0.001, engine.ctx.currentTime - c0);
  };

  try {
    await sleep(2000);
    // Trending, topped up with its radio (public): the dev catalog is small.
    const seed = (await http.get<Song[]>('/songs/trending')).data;
    const radio = seed[0] ? (await http.get<Song[]>(`/songs/${seed[0]._id}/radio`)).data : [];
    const seen = new Set<string>();
    const trending = [...seed, ...radio]
      .filter((s) => !seen.has(s._id) && seen.add(s._id) && s.duration > 40)
      .slice(0, 4);
    if (trending.length < 3) {
      report('setup', false, `only ${trending.length} songs`);
      return;
    }
    useAudioSettingsStore.getState().setPlaybackRateEnabled(false);
    store().setRepeatMode('off');
    store().setAutoplayEnabled(false);
    store().applyShuffleMode('off');

    // 1. Start: playAlbum → source opens → position grows.
    const t0 = Date.now();
    await store().playAlbum(trending, 0);
    const started = await waitFor(() => snap().state === 'playing' && snap().position > 0.2, 8000);
    const song0 = store().currentSong;
    report(
      'start',
      started && store().isPlaying && song0?._id === trending[0]._id,
      `${Date.now() - t0}ms to sound, dur=${snap().duration.toFixed(1)} api=${song0?.duration}`,
    );
    await sleep(1200);
    report('position→store', store().currentTime > 0.5, `store=${store().currentTime.toFixed(2)}`);

    // 2. Pause / resume through the store.
    store().togglePlay();
    await sleep(300);
    const pPaused = snap().position;
    await sleep(1000);
    const still = Math.abs(snap().position - pPaused) < 0.05;
    store().togglePlay();
    const resumed = await waitFor(() => snap().position > pPaused + 0.3, 3000);
    report('pause/resume', still && resumed && snap().state === 'playing', `paused@${pPaused.toFixed(2)}`);

    // 3. Seek through seekVersion.
    store().seekToTime(30);
    const landed = await waitFor(() => Math.abs(snap().position - 30) < 2 && snap().position >= 30, 4000);
    report('seek', landed, `pos=${snap().position.toFixed(2)}`);

    // 4. Playback speed from the settings store (no pitch preservation).
    useAudioSettingsStore.getState().setPlaybackRatePreset('spedUp');
    useAudioSettingsStore.getState().setPlaybackRateEnabled(true);
    await sleep(500);
    const fast = await measureRate(3000);
    useAudioSettingsStore.getState().setPlaybackRateEnabled(false);
    await sleep(500);
    const normal = await measureRate(2000);
    report('rate', Math.abs(fast - PLAYBACK_RATE_PRESETS.spedUp) < 0.03 && Math.abs(normal - 1) < 0.03, `spedUp=${fast.toFixed(3)} normal=${normal.toFixed(3)}`);

    // 5. Instrumental keeps the position (needs a stem on the current song).
    const withStem = store().currentSong?.instrumentalAudioUrl;
    if (withStem) {
      const before = snap().position;
      store().setInstrumentalMode(true);
      const swapped = await waitFor(() => snap().source === withStem && snap().state === 'playing', 5000);
      report('instrumental', swapped && Math.abs(snap().position - before) < 3, `${before.toFixed(1)}→${snap().position.toFixed(1)}`);
      store().setInstrumentalMode(false);
      await waitFor(() => snap().source === store().currentSong?.audioUrl, 5000);
    } else {
      report('instrumental', 'skip', 'first trending song has no stem');
    }

    // 6. Next / previous (previous within 3 s goes back a track).
    await store().playNext();
    const onNext = await waitFor(() => snap().source === store().currentSong?.audioUrl && snap().state === 'playing', 6000);
    report('next', onNext && store().currentSong?._id === trending[1]._id, store().currentSong?.title ?? '');
    await store().playPrevious();
    const onPrev = await waitFor(
      () => store().currentSong?._id === trending[0]._id && snap().source === store().currentSong?.audioUrl && snap().state === 'playing',
      6000,
    );
    report('previous', onPrev, store().currentSong?.title ?? '');

    // 7. Preload 30 s before the end, then a gapless start of the next track.
    const d0 = snap().duration;
    store().seekToTime(d0 - 28);
    for (let i = 0; i < 4; i++) {
      await sleep(1000);
      const x = snap();
      send(`[player] AUTOTEST ${runId} trace state=${x.state} pos=${x.position.toFixed(2)} dur=${x.duration.toFixed(1)} buf=${x.buffering} err=${x.error} store=${store().currentTime.toFixed(1)} playing=${store().isPlaying}`);
    }
    const preloaded = await waitFor(() => engine.preloadedSource !== null, 6000);
    report('preload', preloaded, `standby=${engine.preloadedSource?.slice(-24) ?? 'none'}`);
    await waitFor(() => snap().state === 'ended' || store().currentSong?._id !== trending[0]._id, 40_000, 20);
    const endAt = Date.now();
    const gapless = await waitFor(
      () => store().currentSong?._id === trending[1]._id && snap().state === 'playing' && snap().position > 0,
      5000,
      10,
    );
    report('auto-advance', gapless, `next playing ${Date.now() - endAt}ms after the end`);

    // 8. Repeat one restarts the same track at its end.
    store().setRepeatMode('one');
    store().seekToTime(snap().duration - 2);
    await sleep(4500);
    report(
      'repeat one',
      store().currentSong?._id === trending[1]._id && snap().position < 4 && snap().state === 'playing',
      `pos=${snap().position.toFixed(2)}`,
    );
    store().setRepeatMode('off');

    // 9. Queue end, repeat off, autoplay off: parks on the first track, paused.
    await store().playAlbum(trending.slice(0, 2), 1);
    await waitFor(() => snap().state === 'playing', 6000);
    store().seekToTime(snap().duration - 2);
    const parked = await waitFor(() => !store().isPlaying && store().currentSong?._id === trending[0]._id, 8000);
    report('queue end', parked, `current=${store().currentSong?.title} playing=${store().isPlaying}`);
  } catch (e) {
    report('error', false, String(e));
  } finally {
    store().setAutoplayEnabled(true);
    store().clearQueue();
    report('done', pass > 0 && fail === 0, `${pass} passed, ${fail} failed`);
    delete (globalThis as { __moodifyPlayerLog?: unknown }).__moodifyPlayerLog;
  }
}
