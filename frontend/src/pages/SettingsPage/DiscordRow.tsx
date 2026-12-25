import { useState } from "react";
import toast from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { startDiscordConnect } from "@moodify/shared/api/discord";
import { Button } from "@/components/ui/button";
import { useDisconnectDiscord, useDiscordStatus } from "@/hooks/queries";
import { SettingsRow } from "./SettingsRow";

export const DiscordRow: React.FC = () => {
  const { t } = useTranslation();
  const { data: status } = useDiscordStatus();
  const disconnect = useDisconnectDiscord();
  const [isLeaving, setIsLeaving] = useState(false);

  if (!status?.available) return null;

  const handleConnect = async () => {
    setIsLeaving(true);
    try {
      window.location.assign(await startDiscordConnect());
    } catch {
      setIsLeaving(false);
      toast.error(t("settings.discord.connectFailed"));
    }
  };

  const handleDisconnect = () =>
    disconnect.mutate(undefined, {
      onSuccess: () => toast.success(t("settings.discord.disconnected")),
      onError: () => toast.error(t("settings.discord.disconnectFailed")),
    });

  return (
    <SettingsRow
      label={t("settings.discord.title")}
      description={
        status.connected && status.username
          ? t("settings.discord.connectedAs", { username: status.username })
          : t("settings.discord.desc")
      }
    >
      <Button
        type="button"
        variant="secondary"
        disabled={isLeaving || disconnect.isPending}
        onClick={status.connected ? handleDisconnect : handleConnect}
      >
        {t(
          status.connected
            ? "settings.discord.disconnect"
            : "settings.discord.connect",
        )}
      </Button>
    </SettingsRow>
  );
};
