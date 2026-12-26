import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { unlockAudioElement } from "@/lib/audioBridge";
import { getUserAvatarUrl } from "@/lib/cdn";
import { forgetInvite, pendingInvite } from "@/lib/pendingInvite";
import { useAuthStore } from "@/stores/useAuthStore";
import { jam } from "@/stores/useConnectStore";
import { useJamStore } from "@/stores/useJamStore";

/** A friend's invitation, over any page; and back to the link opened before signing in. */
export function JamInvites() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const invite = useJamStore((s) => s.invites.at(-1));
  const signedIn = useAuthStore((s) =>
    Boolean(s.user && !s.user.requiresOnboarding),
  );

  useEffect(() => {
    if (!signedIn) return;
    const path = pendingInvite();
    if (!path) return;
    navigate(path, { replace: true });
    // Not at once: the sign-in page may still navigate, and must find the same path.
    setTimeout(forgetInvite, 1000);
  }, [signedIn, navigate]);

  if (!invite) return null;
  const { code, host } = invite;
  const join = () => {
    unlockAudioElement();
    jam.dismissInvite(code);
    void jam.join(code);
  };

  return (
    <div
      role="alertdialog"
      aria-label={t("jam.invited", { name: host.name })}
      className="fixed right-4 top-20 z-[90] w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-white/10 bg-zinc-900 p-4 shadow-xl"
    >
      <div className="flex items-center gap-3">
        <Avatar className="size-10">
          <AvatarImage src={getUserAvatarUrl(host)} />
          <AvatarFallback>{host.name[0]}</AvatarFallback>
        </Avatar>
        <p className="min-w-0 text-sm font-medium text-white">
          {t("jam.invited", { name: host.name })}
        </p>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => jam.dismissInvite(code)}>
          {t("jam.dismiss")}
        </Button>
        <Button
          size="sm"
          className="bg-[#8b5cf6] text-white hover:bg-[#7c3aed]"
          onClick={join}
        >
          {t("jam.join")}
        </Button>
      </div>
    </div>
  );
}
