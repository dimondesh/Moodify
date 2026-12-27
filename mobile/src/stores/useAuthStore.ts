import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import {
  completeGoogleIdToken,
  fetchAuthMe,
  loginWithPassword as loginWithPasswordApi,
  verifyEmailCode as verifyEmailCodeApi,
} from '@moodify/shared/api/auth';
import { submitTasteOnboarding } from '@moodify/shared/api/onboarding';
import { mapBackendUser, type AuthResponse, type AuthUser } from '@moodify/shared/lib/authUser';
import { queryClient } from '@/lib/queryClient';
import { kvStorage } from '@/lib/storage';
import i18n, { applyUserLanguage } from '@/lib/i18n';
import { forgetGoogleAccount, requestGoogleIdToken } from '@/lib/google';

const TOKEN_KEY = 'moodify.accessToken';
/** Cached profile (not secret) so a cold start without network still shows the app. */
const USER_KEY = 'moodify-auth-user';

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

interface AuthStore {
  status: AuthStatus;
  accessToken: string | null;
  user: AuthUser | null;
  /** Onboarding is submitted and the first home feed is being built. */
  isBuildingFeed: boolean;
  /** Local copy of a profile change the server has accepted. */
  patchUser: (patch: Partial<AuthUser>) => void;
  completeTasteOnboarding: (artistIds: string[]) => Promise<void>;
  finishFeedBuilding: () => void;
  /** Read the token and cached user, then refresh the user from /auth/me. */
  hydrate: () => Promise<void>;
  loginWithPassword: (email: string, password: string) => Promise<void>;
  /** Confirms a new account's email and signs it in. */
  verifyEmailCode: (email: string, code: string) => Promise<void>;
  /** False when the user closed Google's sheet. */
  loginWithGoogle: () => Promise<boolean>;
  logout: () => Promise<void>;
}

function readCachedUser(): AuthUser | null {
  try {
    const raw = kvStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

function httpStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

export const useAuthStore = create<AuthStore>()((set, get) => {
  const applyAuthResponse = async (data: AuthResponse) => {
    const user = mapBackendUser(data.user);
    await SecureStore.setItemAsync(TOKEN_KEY, data.token);
    kvStorage.setItem(USER_KEY, JSON.stringify(user));
    applyUserLanguage(user.language);
    set({ status: 'signedIn', accessToken: data.token, user });
  };

  const clearSession = async () => {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    kvStorage.removeItem(USER_KEY);
    set({ status: 'signedOut', accessToken: null, user: null, isBuildingFeed: false });
    queryClient.clear();
  };

  return {
    status: 'loading',
    accessToken: null,
    user: null,
    isBuildingFeed: false,

    patchUser: (patch) => {
      const { user } = get();
      if (!user) return;
      const next = { ...user, ...patch };
      kvStorage.setItem(USER_KEY, JSON.stringify(next));
      set({ user: next });
    },

    completeTasteOnboarding: async (artistIds) => {
      // Set first: the response clears requiresOnboarding, which would leave the screen.
      set({ isBuildingFeed: true });
      try {
        await applyAuthResponse((await submitTasteOnboarding(artistIds)) as AuthResponse);
      } catch (error) {
        set({ isBuildingFeed: false });
        throw error;
      }
    },

    finishFeedBuilding: () => set({ isBuildingFeed: false }),

    hydrate: async () => {
      let token: string | null = null;
      try {
        token = await SecureStore.getItemAsync(TOKEN_KEY);
      } catch {
        token = null;
      }
      if (!token) {
        set({ status: 'signedOut' });
        return;
      }
      const cached = readCachedUser();
      applyUserLanguage(cached?.language);
      set({ status: 'signedIn', accessToken: token, user: cached });
      try {
        await applyAuthResponse(await fetchAuthMe(token));
      } catch (error) {
        // Same rule as the web: only a rejected token signs out; network
        // errors keep the cached session.
        const status = httpStatus(error);
        if (status === 401 || status === 404) await clearSession();
      }
    },

    loginWithPassword: async (email, password) => {
      await applyAuthResponse(await loginWithPasswordApi(email, password));
    },

    verifyEmailCode: async (email, code) => {
      await applyAuthResponse(await verifyEmailCodeApi(email, code));
    },

    loginWithGoogle: async () => {
      const idToken = await requestGoogleIdToken();
      if (!idToken) return false;
      await applyAuthResponse(await completeGoogleIdToken(idToken, i18n.language));
      return true;
    },

    logout: async () => {
      if (get().status === 'signedOut') return;
      // So the next Google sign-in asks which account again.
      await forgetGoogleAccount();
      await clearSession();
    },
  };
});
