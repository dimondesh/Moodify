import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { Users } from "lucide-react";
import toast from "react-hot-toast";
import {
  fetchPlaylistInvite,
  joinPlaylistApi,
} from "@moodify/shared/api/playlists";
import { queryKeys } from "@moodify/shared/queryKeys";
import { CoverImage } from "@/components/CoverImage";
import { Button } from "@/components/ui/button";
import MoodifyLoader from "@/components/ui/MoodifyLoader";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import {
  invalidatePlaylistDetail,
  invalidatePlaylistLists,
} from "@/lib/invalidateQueries";
import { rememberInvite } from "@/lib/pendingInvite";
import { useAuthStore } from "@/stores/useAuthStore";

const statusOf = (error: unknown) =>
  (error as { response?: { status?: number } } | null)?.response?.status;

/** The invite link of a shared playlist. */
const JoinPlaylistPage = () => {
  const { t } = useTranslation();
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const signedIn = useAuthStore((s) => Boolean(s.user));
  const [joining, setJoining] = useState(false);
  const invite = useQuery({
    queryKey: queryKeys.playlists.invite(code),
    queryFn: () => fetchPlaylistInvite(code),
    enabled: signedIn,
    staleTime: 0,
    retry: (count, error) => statusOf(error) !== 404 && count < 2,
  });
  const playlist = signedIn ? invite.data : undefined;
  const gone = signedIn && statusOf(invite.error) === 404;

  const join = async () => {
    if (!playlist) return;
    setJoining(true);
    try {
      if (!playlist.isMember) await joinPlaylistApi(code);
      void invalidatePlaylistLists();
      void invalidatePlaylistDetail(playlist._id);
      navigate(`/playlists/${playlist._id}`, { replace: true });
    } catch (error) {
      if (statusOf(error) === 404) void invite.refetch();
      else {
        toast.error(
          t(
            statusOf(error) === 409
              ? "pages.playlist.collab.full"
              : "pages.playlist.collab.failed",
          ),
        );
      }
    } finally {
      setJoining(false);
    }
  };
  const signIn = () => {
    rememberInvite(`/playlists/join/${code}`);
    navigate("/login");
  };

  if (signedIn && invite.isPending) {
    return (
      <div className="flex h-full min-h-[70vh] items-center justify-center">
        <MoodifyLoader />
      </div>
    );
  }

  const title = playlist
    ? playlist.title
    : t(
        gone
          ? "pages.playlist.collab.goneTitle"
          : "pages.playlist.collab.joinTitleUnknown",
      );
  const hint = !signedIn
    ? t("pages.playlist.collab.signIn")
    : playlist
      ? t("pages.playlist.collab.joinHint")
      : t(
          gone
            ? "pages.playlist.collab.goneHint"
            : "pages.playlist.collab.failed",
        );

  return (
    <div className="flex h-full min-h-[70vh] items-center justify-center">
      <div className="flex max-w-md flex-col items-center gap-6 px-4 text-center">
        {playlist ? (
          <CoverImage
            entity={playlist}
            size="large"
            defaultUrl={CDN_DEFAULT_ALBUM_COVER}
            alt={playlist.title}
            className="size-48 rounded-md object-cover shadow-xl"
          />
        ) : (
          <Users className="size-20 text-violet-500" />
        )}
        <div className="space-y-2">
          {playlist?.owner && (
            <p className="text-sm text-zinc-300">
              {t("pages.playlist.collab.joinTitle", {
                name: playlist.owner.fullName,
              })}
            </p>
          )}
          <h1 className="break-words text-2xl font-bold text-white">{title}</h1>
          <p className="text-neutral-400">{hint}</p>
        </div>
        {(playlist || !signedIn) && (
          <Button
            className="bg-violet-500 text-white hover:bg-violet-600"
            disabled={joining}
            onClick={signedIn ? () => void join() : signIn}
          >
            {t(
              !signedIn
                ? "auth.signIn"
                : playlist?.isMember
                  ? "pages.playlist.collab.open"
                  : "pages.playlist.collab.join",
            )}
          </Button>
        )}
      </div>
    </div>
  );
};

export default JoinPlaylistPage;
