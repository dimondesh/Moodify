/**
 * Dev-only check of the phase 3c account features against the API the app points
 * at, as the signed-in user: socket presence and "listening now", privacy,
 * language and name changes (all restored), the password error path and the
 * profile queries. Sends no messages and follows nobody. Run with:
 *   defaults write com.moodify.mobile moodifyDevScreen -string "t1|/|noseed,account"
 */
import { fetchAuthMe, updateUserProfile } from '@moodify/shared/api/auth';
import { fetchProfilePageData } from '@moodify/shared/api/profile';
import { mapBackendUser, type AuthUser } from '@moodify/shared/lib/authUser';
import type { Song } from '@moodify/shared/types';
import { changePassword, setAnonymous, setLanguage, setShowRecentArtists } from '@/lib/account';
import { http } from '@/lib/api';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, timeoutMs = 8000): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return true;
    await sleep(100);
  }
  return check();
}

export async function runAccountAutotest(runId: string) {
  let failed = 0;
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} ${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  };

  const { accessToken: token, user } = useAuthStore.getState();
  if (!token || !user) return report('signed in', false);
  const server = async (): Promise<AuthUser> => mapBackendUser((await fetchAuthMe(token)).user);
  const chat = useChatStore.getState;
  const before = await server();
  const rename = async (fullName: string) => {
    const form = new FormData();
    form.append('fullName', fullName);
    await updateUserProfile(form, token);
  };

  try {
    if (before.isAnonymous) await setAnonymous(false);
    report('socket connected', await waitFor(() => chat().isConnected));
    report('online includes me', await waitFor(() => chat().onlineUsers.has(user.id)));
    await chat().fetchUsers();
    report('mutuals', !chat().usersError, `${chat().users.length} users`);

    const [song] = (await http.get<Song[]>('/songs/trending')).data;
    const mine = () => chat().userActivities.get(user.id);
    await usePlayerStore.getState().playAlbum([song], 0);
    report(
      'listening now',
      await waitFor(() => {
        const a = mine();
        return typeof a === 'object' && a.songId === song._id;
      }),
    );
    usePlayerStore.getState().togglePlay();
    report('pause is idle', await waitFor(() => mine() === 'Idle'));

    usePlayerStore.getState().togglePlay();
    await waitFor(() => typeof mine() === 'object');
    await setAnonymous(true);
    // The server drops an anonymous user from the activities altogether.
    report('anonymous hides activity', await waitFor(() => typeof mine() !== 'object'));
    report('anonymous saved', (await server()).isAnonymous === true);
    await setAnonymous(false);
    report('visible again with the song', await waitFor(() => typeof mine() === 'object'));
    usePlayerStore.getState().clearQueue();

    const show = before.showRecentlyListenedArtists ?? true;
    await setShowRecentArtists(!show);
    report('recent artists privacy', (await server()).showRecentlyListenedArtists === !show);

    const other = before.language === 'uk' ? 'en' : 'uk';
    await setLanguage(other);
    report('language', (await server()).language === other);

    await rename(`${before.fullName} t`);
    report('rename', (await server()).fullName === `${before.fullName} t`);

    const rejected = await changePassword('not-the-password-0', 'Autotest123').then(
      () => 0,
      (e) => (e as { response?: { status?: number } }).response?.status ?? -1,
    );
    report('wrong password rejected', rejected >= 400, `status ${rejected}`);

    const page = await fetchProfilePageData(user.id);
    report(
      'profile data',
      page.profile._id === user.id && Array.isArray(page.followers),
      `followers=${page.followers.length} following=${page.following.length} playlists=${page.profile.playlists?.length ?? 0} top=${page.topTracksThisMonth.length}`,
    );
  } catch (e) {
    const body = (e as { response?: { data?: unknown } }).response?.data;
    report('error', false, `${e} ${JSON.stringify(body ?? '')}`);
  } finally {
    try {
      await rename(before.fullName);
      await setLanguage(before.language ?? 'ru');
      await setShowRecentArtists(before.showRecentlyListenedArtists ?? true);
      await setAnonymous(before.isAnonymous ?? false);
      const after = await server();
      report(
        'restored',
        after.fullName === before.fullName &&
          after.isAnonymous === before.isAnonymous &&
          after.showRecentlyListenedArtists === before.showRecentlyListenedArtists,
      );
    } catch (e) {
      report('restored', false, String(e));
    }
    report('done', failed === 0, `${failed} failed`);
  }
}
