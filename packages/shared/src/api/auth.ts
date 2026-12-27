import { http } from "./platform";

export async function fetchAuthMe(token: string) {
  const response = await http().get("/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}

export async function loginWithPassword(email: string, password: string) {
  const response = await http().post("/auth/login", {
    email: email.trim().toLowerCase(),
    password,
  });
  return response.data;
}

export async function registerAccount(
  email: string,
  password: string,
  fullName: string,
  /** What the app is shown in now: a new account keeps it. */
  language?: string,
) {
  await http().post("/auth/register", {
    email: email.trim().toLowerCase(),
    password,
    fullName: fullName.trim(),
    language,
  });
}

export async function verifyEmailCode(email: string, code: string) {
  const response = await http().post("/auth/verify-email", {
    email: email.trim().toLowerCase(),
    code: String(code).trim(),
  });
  return response.data;
}

export async function resendVerificationEmail(email: string) {
  await http().post("/auth/resend-verification", {
    email: email.trim().toLowerCase(),
  });
}

export async function completeGoogleAccessToken(
  accessToken: string,
  language?: string,
) {
  const response = await http().post("/auth/google", { accessToken, language });
  return response.data;
}

/** Native apps (the web has an access token instead). */
export async function completeGoogleIdToken(idToken: string, language?: string) {
  const response = await http().post("/auth/google", { idToken, language });
  return response.data;
}

export async function checkAuthEmail(email: string) {
  const response = await http().post("/auth/check-email", {
    email: email.trim().toLowerCase(),
  });
  return response.data;
}

export async function forgotPassword(email: string) {
  await http().post("/auth/forgot-password", {
    email: email.trim().toLowerCase(),
  });
}

export async function verifyResetCode(email: string, code: string) {
  const response = await http().post("/auth/verify-reset-code", {
    email: email.trim().toLowerCase(),
    code: String(code).trim(),
  });
  return response.data;
}

export async function resetPasswordWithToken(
  resetToken: string,
  newPassword: string,
) {
  await http().post("/auth/reset-password", {
    resetToken,
    newPassword,
  });
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  token: string,
) {
  await http().post(
    "/auth/change-password",
    { currentPassword, newPassword },
    { headers: { Authorization: `Bearer ${token}` } },
  );
}

export async function deleteAccount(
  payload: { password?: string; confirmEmail?: string },
  token: string,
) {
  await http().delete("/auth/account", {
    data: payload,
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function updateUserLanguage(language: string) {
  await http().put("/users/language", { language });
}

export async function updateUserProfile(formData: FormData, token: string) {
  const response = await http().put("/users/me", formData, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "multipart/form-data",
    },
  });
  return response.data;
}

export async function updateUserPrivacy(isAnonymous: boolean) {
  await http().put("/users/privacy", { isAnonymous });
}

export async function updateRecentlyListenedArtistsPrivacy(
  showRecentlyListenedArtists: boolean,
) {
  await http().put("/users/recently-listened-artists-privacy", {
    showRecentlyListenedArtists,
  });
}
