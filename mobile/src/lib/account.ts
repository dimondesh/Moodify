/** Account changes of the settings pages (web: useAuthStore actions). */
import {
  changePassword as changePasswordApi,
  deleteAccount as deleteAccountApi,
  updateRecentlyListenedArtistsPrivacy,
  updateUserLanguage,
  updateUserPrivacy,
} from '@moodify/shared/api/auth';
import i18n from '@/lib/i18n';
import { clearAllDownloads } from '@/offline/useOfflineStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { emitActivity } from '@/stores/useChatStore';
import { toast } from '@/stores/useToastStore';

const auth = () => useAuthStore.getState();

export async function setLanguage(language: string) {
  await i18n.changeLanguage(language);
  // Kept locally even if saving fails, as on the web.
  auth().patchUser({ language });
  await updateUserLanguage(language).catch(() => {});
}

export async function setAnonymous(isAnonymous: boolean) {
  auth().patchUser({ isAnonymous });
  try {
    await updateUserPrivacy(isAnonymous);
    // Only now: the server decides from the saved setting what friends see.
    emitActivity(true);
    toast.show(i18n.t(isAnonymous ? 'toasts.anonymousEnabled' : 'toasts.anonymousDisabled'));
  } catch {
    auth().patchUser({ isAnonymous: !isAnonymous });
    toast.error(i18n.t('toasts.privacyUpdateFailed'));
  }
}

export async function setShowRecentArtists(show: boolean) {
  auth().patchUser({ showRecentlyListenedArtists: show });
  try {
    await updateRecentlyListenedArtistsPrivacy(show);
    toast.show(
      i18n.t(
        show
          ? 'toasts.recentlyListenedArtistsEnabled'
          : 'toasts.recentlyListenedArtistsDisabled',
      ),
    );
  } catch {
    auth().patchUser({ showRecentlyListenedArtists: !show });
    toast.error(i18n.t('toasts.privacyUpdateFailed'));
  }
}

export async function changePassword(current: string, next: string) {
  const token = auth().accessToken;
  if (!token) throw new Error('Not authenticated');
  await changePasswordApi(current, next, token);
}

export async function deleteAccount(payload: { password?: string; confirmEmail?: string }) {
  const token = auth().accessToken;
  if (!token) throw new Error('Not authenticated');
  await deleteAccountApi(payload, token);
  clearAllDownloads();
  await auth().logout();
}
