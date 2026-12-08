/** Native Google sign-in; the ID token goes to POST /auth/google. */
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from './config';

export const isGoogleConfigured = Boolean(GOOGLE_IOS_CLIENT_ID && GOOGLE_WEB_CLIENT_ID);

if (isGoogleConfigured) {
  GoogleSignin.configure({
    iosClientId: GOOGLE_IOS_CLIENT_ID,
    // The ID token is issued for this audience on both platforms.
    webClientId: GOOGLE_WEB_CLIENT_ID,
  });
}

/** Null when the user closed the sheet. */
export async function requestGoogleIdToken(): Promise<string | null> {
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const response = await GoogleSignin.signIn();
  if (response.type !== 'success') return null;
  if (!response.data.idToken) throw new Error('Google returned no ID token');
  return response.data.idToken;
}

export async function forgetGoogleAccount() {
  if (isGoogleConfigured) await GoogleSignin.signOut().catch(() => {});
}
