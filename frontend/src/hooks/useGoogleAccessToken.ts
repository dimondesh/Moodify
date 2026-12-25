import { useCallback } from "react";
import { useGoogleLogin } from "@react-oauth/google";
import { desktop } from "@/lib/desktopApp";

interface Options {
  onToken: (accessToken: string) => void;
  onError: () => void;
}

/** Starts "Continue with Google". Google refuses app windows: the desktop app asks the system browser. */
export function useGoogleAccessToken({ onToken, onError }: Options): () => void {
  const inPage = useGoogleLogin({
    onSuccess: ({ access_token }) => onToken(access_token),
    onError,
    scope: "openid email profile",
  });
  return useCallback(() => {
    if (desktop) desktop.googleLogin().then(onToken, onError);
    else inPage();
  }, [inPage, onToken, onError]);
}
