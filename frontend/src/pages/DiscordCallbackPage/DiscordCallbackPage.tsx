import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { finishDiscordConnect } from "@moodify/shared/api/discord";
import { queryKeys } from "@moodify/shared/queryKeys";
import { queryClient } from "@/lib/queryClient";

/** Discord returns here after its consent page, for the mobile app too. */
const DiscordCallbackPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // The code works once, and StrictMode runs effects twice.
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    const { search } = window.location;
    const params = new URLSearchParams(search);
    const code = params.get("code");
    const state = params.get("state");

    if (state?.startsWith("app.")) {
      window.location.replace(`moodify://discord${search}`);
      return;
    }

    void (async () => {
      // Without a code they pressed Cancel.
      if (code && state) {
        try {
          const status = await finishDiscordConnect(code, state);
          queryClient.setQueryData(queryKeys.discord, status);
          toast.success(t("settings.discord.connected"));
        } catch {
          toast.error(t("settings.discord.connectFailed"));
        }
      }
      navigate("/settings", { replace: true });
    })();
  }, [navigate, t]);

  return (
    <div className="min-h-screen flex items-center justify-center text-zinc-400">
      {t("settings.discord.connecting")}
    </div>
  );
};

export default DiscordCallbackPage;
