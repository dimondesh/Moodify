import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import MoodifyLogo from "@/components/MoodifyLogo";
import { useGoogleAccessToken } from "@/hooks/useGoogleAccessToken";

/**
 * Opened in the system browser by the macOS app (desktop/src/googleLogin.js):
 * signs in with Google and hands the token to the app, which listens on this
 * machine only. In the hash, so it reaches no server log.
 */
const DesktopLoginPage = () => {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const port = Number(params.get("port"));
  const state = params.get("state") ?? "";
  const valid = Number.isInteger(port) && port > 1023 && port < 65536 && state !== "";
  const configured = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim());

  return (
    <div className="min-h-screen bg-[#0f0f0f] text-white flex flex-col items-center justify-center gap-6 p-6 text-center">
      <MoodifyLogo />
      <h1 className="text-2xl font-bold">{t("desktopLogin.title")}</h1>
      {valid && configured ? (
        <>
          <p className="text-sm text-gray-400">{t("desktopLogin.hint")}</p>
          <GoogleButton port={port} state={state} />
        </>
      ) : (
        <p className="text-sm text-gray-400">{t("desktopLogin.invalid")}</p>
      )}
    </div>
  );
};

function GoogleButton({ port, state }: { port: number; state: string }) {
  const { t } = useTranslation();
  const signIn = useGoogleAccessToken({
    onToken: (token) => {
      const hash = new URLSearchParams({ state, token });
      window.location.replace(`http://127.0.0.1:${port}/#${hash}`);
    },
    onError: () => toast.error(t("auth.googleSignInFailed")),
  });
  return (
    <Button
      onClick={signIn}
      variant="outline"
      className="w-full max-w-xs h-12 border-gray-700 hover:bg-gray-900 rounded-full"
    >
      <img src="/google.svg" alt="" className="w-5 h-5 mr-3" />
      {t("auth.continueWithGoogle")}
    </Button>
  );
}

export default DesktopLoginPage;
