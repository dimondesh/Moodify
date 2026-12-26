import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Users } from "lucide-react";
import type { JamUser } from "@moodify/shared/player/jam";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import MoodifyLoader from "@/components/ui/MoodifyLoader";
import { unlockAudioElement } from "@/lib/audioBridge";
import { getUserAvatarUrl } from "@/lib/cdn";
import { PENDING_JAM_KEY } from "@/lib/pendingJam";
import { useAuthStore } from "@/stores/useAuthStore";
import { useChatStore } from "@/stores/useChatStore";
import { jam } from "@/stores/useConnectStore";
import { useJamStore } from "@/stores/useJamStore";

type Preview =
  | { status: "loading" | "over" | "failed" }
  | { status: "ready"; host: JamUser; count: number };

/** The link to a Jam. A button, not joining at once: a browser needs a click for sound. */
const JamPage = () => {
  const { t } = useTranslation();
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const signedIn = useAuthStore((s) => Boolean(s.user && !s.user.isAnonymous));
  const isConnected = useChatStore((s) => s.isConnected);
  const joined = useJamStore((s) => s.session?.code === code);
  const [preview, setPreview] = useState<Preview>({ status: "loading" });
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (!signedIn) return;
    // No connection for a while: say so.
    if (!isConnected) {
      const timer = setTimeout(() => setPreview({ status: "failed" }), 8000);
      return () => clearTimeout(timer);
    }
    let current = true;
    void jam.preview(code).then((answer) => {
      if (!current) return;
      if (answer?.ok && answer.host) {
        setPreview({ status: "ready", host: answer.host, count: answer.count ?? 1 });
      } else {
        setPreview({ status: answer ? "over" : "failed" });
      }
    });
    return () => {
      current = false;
    };
  }, [code, signedIn, isConnected]);

  useEffect(() => {
    if (joined) navigate("/", { replace: true });
  }, [joined, navigate]);

  const join = () => {
    unlockAudioElement();
    setJoining(true);
    void jam.join(code).finally(() => setJoining(false));
  };
  const signIn = () => {
    sessionStorage.setItem(PENDING_JAM_KEY, code);
    navigate("/login");
  };

  if (signedIn && preview.status === "loading") {
    return (
      <div className="flex h-full min-h-[70vh] items-center justify-center">
        <MoodifyLoader />
      </div>
    );
  }

  const host = signedIn && preview.status === "ready" ? preview.host : null;
  const title = host
    ? t("jam.pageTitle", { name: host.name })
    : signedIn && preview.status === "over"
      ? t("jam.overTitle")
      : t("jam.title");
  const hint = host
    ? t("jam.pageHint")
    : !signedIn
      ? t("jam.signIn")
      : preview.status === "over"
        ? t("jam.overHint")
        : t("jam.failed");

  return (
    <div className="flex h-full min-h-[70vh] items-center justify-center">
      <div className="flex max-w-md flex-col items-center gap-6 px-4 text-center">
        {host ? (
          <Avatar className="size-24">
            <AvatarImage src={getUserAvatarUrl(host)} />
            <AvatarFallback className="text-3xl">{host.name[0]}</AvatarFallback>
          </Avatar>
        ) : (
          <Users className="size-20 text-violet-500" />
        )}
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-white">{title}</h1>
          {signedIn && preview.status === "ready" && (
            <p className="text-sm text-zinc-300">
              {t("jam.members", { count: preview.count })}
            </p>
          )}
          <p className="text-neutral-400">{hint}</p>
        </div>
        {(host || !signedIn) && (
          <Button
            className="bg-violet-500 text-white hover:bg-violet-600"
            disabled={joining}
            onClick={signedIn ? join : signIn}
          >
            {t(signedIn ? "jam.join" : "auth.signIn")}
          </Button>
        )}
      </div>
    </div>
  );
};

export default JamPage;
