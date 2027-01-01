import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router-dom";
import { openRadioApi, type RadioKind } from "@moodify/shared/api/playlists";
import { queryKeys } from "@moodify/shared/queryKeys";
import PlaylistDetailsSkeleton from "@/components/ui/skeletons/PlaylistDetailsSkeleton";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/stores/useAuthStore";

/** `/radio/song/<id>`, `/radio/artist/<id>`: opens the playlist, which the server may have to make. */
const RadioPage = () => {
  const { t } = useTranslation();
  const { kind = "", id = "" } = useParams();
  const userId = useAuthStore((s) =>
    s.user && !s.user.isAnonymous ? s.user.id : undefined,
  );
  const radio = useQuery({
    queryKey: queryKeys.radio(userId ?? "", kind, id),
    queryFn: () => openRadioApi(kind as RadioKind, id),
    enabled: Boolean(userId),
    // The server may delete a radio nobody opens: always ask for its id.
    gcTime: 0,
    retry: false,
  });

  if (!userId) return <Navigate to="/login" replace />;
  if (radio.data) {
    return <Navigate to={`/playlists/${radio.data.playlistId}`} replace />;
  }
  if (radio.isError) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center text-zinc-400">
        <p>{t("radio.unavailable")}</p>
        <Button variant="outline" onClick={() => void radio.refetch()}>
          {t("mobile.retry")}
        </Button>
      </main>
    );
  }
  return <PlaylistDetailsSkeleton />;
};

export default RadioPage;
