import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Link2, LogOut, RotateCw, X } from "lucide-react";
import toast from "react-hot-toast";
import {
  createPlaylistInvite,
  removeCollaboratorApi,
} from "@moodify/shared/api/playlists";
import {
  isPlaylistCollaborator,
  playlistCollaborators,
} from "@moodify/shared/lib/playlistKinds";
import { queryKeys } from "@moodify/shared/queryKeys";
import type { Playlist, PlaylistPerson } from "@moodify/shared/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getUserAvatarUrl } from "@/lib/imageUrl";
import {
  invalidatePlaylistDetail,
  forgetPlaylist,
  refreshPlaylistLibrary,
} from "@/lib/invalidateQueries";
import { queryClient } from "@/lib/queryClient";
import { useAuthStore } from "@/stores/useAuthStore";

type CollaboratorsDialogProps = {
  playlist: Playlist;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The people of a playlist: the owner invites and removes, a collaborator can leave. */
export function CollaboratorsDialog({
  playlist,
  open,
  onOpenChange,
}: CollaboratorsDialogProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const userId = useAuthStore((s) => s.user?.id);
  const [busy, setBusy] = useState(false);
  /** Whom to remove, after a confirmation; yourself means leaving. */
  const [leaving, setLeaving] = useState<PlaylistPerson | null>(null);

  const isOwner = Boolean(userId && playlist.owner?._id === userId);
  const collaborators = playlistCollaborators(playlist);
  const people = playlist.owner
    ? [playlist.owner, ...collaborators]
    : collaborators;
  const isSelf = leaving?._id === userId;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      console.error("Playlist collaborators:", error);
      toast.error(t("pages.playlist.collab.failed"));
    } finally {
      setBusy(false);
    }
  };

  const copyLink = () =>
    run(async () => {
      const link = createPlaylistInvite(playlist._id).then(
        ({ code }) => `${window.location.origin}/playlists/join/${code}`,
      );
      // Safari copies only within the click, so it gets a promise, not the awaited text.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": link.then(
              (url) => new Blob([url], { type: "text/plain" }),
            ),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(await link);
      }
      toast.success(t("pages.playlist.collab.linkCopied"));
    });

  const resetLink = () =>
    run(async () => {
      await createPlaylistInvite(playlist._id, true);
      toast.success(t("pages.playlist.collab.resetDone"));
    });

  const confirmRemoval = () =>
    run(async () => {
      if (!leaving) return;
      await removeCollaboratorApi(playlist._id, leaving._id);
      setLeaving(null);
      if (isSelf) {
        onOpenChange(false);
        navigate("/library");
        await forgetPlaylist(playlist._id);
        queryClient.removeQueries({
          queryKey: queryKeys.playlists.detail(playlist._id),
        });
      } else {
        await invalidatePlaylistDetail(playlist._id);
      }
      await refreshPlaylistLibrary();
    });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="bg-zinc-900 text-white border-0 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("pages.playlist.collab.title")}</DialogTitle>
            <DialogDescription
              className={isOwner ? "text-zinc-400" : "sr-only"}
            >
              {t("pages.playlist.collab.about")}
            </DialogDescription>
          </DialogHeader>

          <ul className="-mx-2 max-h-[45vh] overflow-y-auto">
            {people.map((person) => {
              const isTheOwner = person._id === playlist.owner?._id;
              return (
                <li key={person._id} className="flex items-center gap-3 p-2">
                  <img
                    src={getUserAvatarUrl(person)}
                    alt=""
                    className="size-10 shrink-0 rounded-full object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      className="block max-w-full truncate text-left font-medium hover:underline"
                      onClick={() => {
                        onOpenChange(false);
                        navigate(`/users/${person._id}`);
                      }}
                    >
                      {person.fullName}
                      {person._id === userId &&
                        ` (${t("pages.playlist.collab.you")})`}
                    </button>
                    <p className="text-xs text-zinc-400">
                      {t(
                        isTheOwner
                          ? "pages.playlist.collab.owner"
                          : "pages.playlist.collab.collaborator",
                      )}
                    </p>
                  </div>
                  {isOwner && !isTheOwner && (
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      onClick={() => setLeaving(person)}
                      aria-label={t("pages.playlist.collab.remove", {
                        name: person.fullName,
                      })}
                    >
                      <X className="size-4" />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>

          {isOwner && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                className="flex-1 bg-violet-500 text-white hover:bg-violet-600"
                disabled={busy}
                onClick={() => void copyLink()}
              >
                <Link2 className="mr-2 size-4" />
                {t("pages.playlist.collab.copyLink")}
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                title={t("pages.playlist.collab.resetHint")}
                onClick={() => void resetLink()}
              >
                <RotateCw className="mr-2 size-4" />
                {t("pages.playlist.collab.resetLink")}
              </Button>
            </div>
          )}
          {isPlaylistCollaborator(playlist, userId) && (
            <Button
              variant="ghost"
              className="justify-start text-red-400 hover:text-red-300"
              disabled={busy}
              onClick={() =>
                setLeaving(
                  collaborators.find((person) => person._id === userId) ?? null,
                )
              }
            >
              <LogOut className="mr-2 size-4" />
              {t("pages.playlist.collab.leave")}
            </Button>
          )}
        </DialogContent>
      </Dialog>

      {/* A Dialog, not an AlertDialog: that one keeps its own layer stack and, opened over
          this dialog, would leave the page unclickable. */}
      <Dialog
        open={Boolean(leaving)}
        onOpenChange={(isOpen) => !isOpen && setLeaving(null)}
      >
        <DialogContent
          role="alertdialog"
          className="bg-zinc-900 text-white border-0"
        >
          <DialogHeader>
            <DialogTitle>
              {isSelf
                ? t("pages.playlist.collab.leaveTitle")
                : t("pages.playlist.collab.removeTitle", {
                    name: leaving?.fullName,
                  })}
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              {t(
                isSelf
                  ? "pages.playlist.collab.leaveText"
                  : "pages.playlist.collab.removeText",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              className="bg-zinc-800/50 text-white hover:bg-zinc-600"
              disabled={busy}
              onClick={() => setLeaving(null)}
            >
              {t("pages.playlist.collab.cancel")}
            </Button>
            <Button
              className="bg-red-600 text-white hover:bg-red-700"
              disabled={busy}
              onClick={() => void confirmRemoval()}
            >
              {t(
                isSelf
                  ? "pages.playlist.collab.leaveConfirm"
                  : "pages.playlist.collab.removeConfirm",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
