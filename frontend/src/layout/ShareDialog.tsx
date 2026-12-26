import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, Link2, Loader2, Search, Share } from "lucide-react";
import { Drawer } from "vaul";
import toast from "react-hot-toast";
import {
  filterFriends,
  SHARE_MESSAGE_MAX,
  SHARE_SEARCH_FROM,
  sharePath,
  shareWithFriends,
  sortByRecentShares,
} from "@moodify/shared/lib/share";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { CoverImage } from "@/components/CoverImage";
import { DESKTOP_MEDIA_QUERY } from "@/constants/breakpoints";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { CDN_DEFAULT_ALBUM_COVER, getUserAvatarUrl } from "@/lib/cdn";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { useChatStore } from "@/stores/useChatStore";
import type { ShareEntity } from "@/stores/useUIStore";

const FIELD =
  "h-10 w-full rounded-md bg-zinc-800 text-base text-white placeholder:text-zinc-500 outline-none focus-visible:ring-2 focus-visible:ring-violet-500 lg:text-sm";
const SECONDARY =
  "h-11 min-w-0 flex-1 bg-zinc-800 text-white hover:bg-zinc-700";

/** The friends in the order of the last shares, with several to pick. */
function FriendPicker({
  isDesktop,
  userId,
  selected,
  onToggle,
}: {
  isDesktop: boolean;
  userId: string;
  selected: string[];
  onToggle: (friendId: string) => void;
}) {
  const { t } = useTranslation();
  const { users, isLoading, error } = useChatStore();
  const [query, setQuery] = useState("");
  const friends = useMemo(
    () => sortByRecentShares(users, userId),
    [users, userId],
  );
  const shown = filterFriends(friends, query);

  if (!friends.length) {
    return (
      <div className="flex min-h-24 items-center justify-center px-6 pb-4 text-center text-sm text-zinc-400">
        {isLoading ? (
          <Loader2 className="size-5 animate-spin" />
        ) : error ? (
          t("errors.loadingFailed")
        ) : (
          t("share.noFriends")
        )}
      </div>
    );
  }

  return (
    <div className="pb-3">
      {friends.length > SHARE_SEARCH_FROM && (
        <div className="relative mx-4 mb-2">
          <Search className="absolute left-3 top-3 size-4 text-zinc-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("share.search")}
            aria-label={t("share.search")}
            className={cn(FIELD, "pl-9 pr-3")}
          />
        </div>
      )}
      <div
        data-vaul-no-drag
        className={cn(
          "px-2 py-1 hide-scrollbar",
          isDesktop
            ? "grid max-h-56 grid-cols-5 overflow-y-auto"
            : "flex overflow-x-auto overscroll-x-contain",
        )}
      >
        {shown.map((friend) => {
          const checked = selected.includes(friend._id);
          return (
            <button
              key={friend._id}
              type="button"
              aria-pressed={checked}
              title={friend.fullName}
              onClick={() => onToggle(friend._id)}
              className="group flex w-[4.5rem] shrink-0 flex-col items-center gap-1.5 rounded-md py-1.5 outline-none focus-visible:bg-zinc-800"
            >
              <span className="relative">
                <img
                  src={getUserAvatarUrl(friend)}
                  alt=""
                  className={cn(
                    "size-13 rounded-full object-cover ring-2 ring-offset-2 ring-offset-zinc-900 transition-shadow",
                    checked
                      ? "ring-violet-500"
                      : "ring-transparent group-hover:ring-zinc-600",
                  )}
                />
                {checked && (
                  <span className="absolute -bottom-0.5 -right-0.5 flex size-5 items-center justify-center rounded-full bg-violet-500 text-white">
                    <Check className="size-3.5" strokeWidth={3} />
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "w-full truncate px-0.5 text-center text-xs",
                  checked ? "text-white" : "text-zinc-400",
                )}
              >
                {friend.fullName}
              </span>
            </button>
          );
        })}
        {!shown.length && (
          <p className="col-span-5 w-full py-8 text-center text-sm text-zinc-400">
            {t("share.noMatches")}
          </p>
        )}
      </div>
    </div>
  );
}

function SharePanel({
  entity,
  isDesktop,
  heading,
  onClose,
}: {
  entity: ShareEntity;
  isDesktop: boolean;
  heading: ReactNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.user?.id);
  const fetchUsers = useChatStore((s) => s.fetchUsers);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (userId) void fetchUsers();
  }, [userId, fetchUsers]);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const url = `${window.location.origin}${sharePath(entity.type, entity.id)}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("common.copyFailed"));
    }
  };

  const toggle = (friendId: string) =>
    setSelected((ids) =>
      ids.includes(friendId)
        ? ids.filter((id) => id !== friendId)
        : [...ids, friendId],
    );

  const send = async () => {
    if (!userId || sending) return;
    setSending(true);
    const failed = await shareWithFriends(useChatStore.getState().socket, {
      userId,
      friendIds: selected,
      type: entity.type,
      id: entity.id,
      message,
    });
    setSending(false);
    if (failed.length) {
      setSelected(failed);
      toast.error(
        t(
          failed.length < selected.length ? "share.failedSome" : "share.failed",
        ),
      );
      return;
    }
    toast.success(t("share.sent"));
    onClose();
  };

  return (
    // The space bar plays and pauses from anywhere else (MainLayout).
    <div onKeyDown={(e) => e.key === " " && e.stopPropagation()}>
      <div className={cn("flex items-center gap-3 p-4", isDesktop && "pr-12")}>
        <CoverImage
          entity={entity}
          size="thumb"
          defaultUrl={CDN_DEFAULT_ALBUM_COVER}
          alt=""
          className="size-13 shrink-0 rounded-md object-cover"
        />
        <div className="min-w-0 flex-1">
          {heading}
          <p className="truncate text-sm text-zinc-400">{entity.subtitle}</p>
        </div>
      </div>

      {userId && (
        <FriendPicker
          isDesktop={isDesktop}
          userId={userId}
          selected={selected}
          onToggle={toggle}
        />
      )}

      <div className="border-t border-zinc-800 p-4">
        {selected.length > 0 ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={SHARE_MESSAGE_MAX}
              placeholder={t("share.message")}
              aria-label={t("share.message")}
              className={cn(FIELD, "px-3")}
            />
            <Button
              type="submit"
              disabled={sending}
              className="h-11 w-full bg-violet-500 text-white hover:bg-violet-600"
            >
              {sending && <Loader2 className="mr-2 size-4 animate-spin" />}
              {t("common.send")}
              {selected.length > 1 && ` · ${selected.length}`}
            </Button>
          </form>
        ) : (
          <div className="flex gap-2">
            <Button className={SECONDARY} onClick={() => void copy()}>
              {copied ? (
                <Check className="mr-2 size-4 text-violet-400" />
              ) : (
                <Link2 className="mr-2 size-4" />
              )}
              <span className="truncate" aria-live="polite">
                {t(copied ? "share.copied" : "share.copyLink")}
              </span>
            </Button>
            {!isDesktop && "share" in navigator && (
              <Button
                className={cn(SECONDARY, "flex-none px-5")}
                onClick={() =>
                  // Closing the system sheet rejects too.
                  void navigator
                    .share({ title: entity.title, url })
                    .catch(() => {})
                }
              >
                <Share className="mr-2 size-4" />
                {t("share.more")}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const TITLE = "truncate text-base font-semibold leading-snug text-white";

/** The one place to share from, opened with useUIStore's openShareDialog. */
export function ShareDialog({
  entity,
  onClose,
}: {
  entity: ShareEntity | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  // Stays while the dialog fades out.
  const [shown, setShown] = useState(entity);
  if (entity && entity !== shown) setShown(entity);

  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };

  if (isDesktop) {
    return (
      <Dialog open={Boolean(entity)} onOpenChange={onOpenChange}>
        <DialogContent
          onOverlayClick={onClose}
          className="block border-0 bg-zinc-900 p-0 text-white sm:max-w-[25rem]"
        >
          <DialogDescription className="sr-only">
            {t("share.title")}
          </DialogDescription>
          {shown && (
            <SharePanel
              entity={shown}
              isDesktop
              heading={
                <DialogTitle className={TITLE}>{shown.title}</DialogTitle>
              }
              onClose={onClose}
            />
          )}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Drawer.Root open={Boolean(entity)} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        {/* Over the full-screen player. */}
        <Drawer.Overlay className="fixed inset-0 z-[100] bg-black/50" />
        <Drawer.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-[100] rounded-t-2xl bg-zinc-900 pb-[env(safe-area-inset-bottom)] text-white outline-none"
        >
          <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-zinc-600" />
          {shown && (
            <SharePanel
              entity={shown}
              isDesktop={false}
              heading={
                <Drawer.Title className={TITLE}>{shown.title}</Drawer.Title>
              }
              onClose={onClose}
            />
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
