/** The page of an invite link (a Jam, a playlist) opened before signing in. */
const KEY = "moodify-pending-invite";

export const rememberInvite = (path: string) =>
  sessionStorage.setItem(KEY, path);

export const pendingInvite = () => sessionStorage.getItem(KEY);

export const forgetInvite = () => sessionStorage.removeItem(KEY);
