import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Link2, LogOut, UserPlus, Users, X } from "lucide-react";
import toast from "react-hot-toast";
import type { JamSession } from "@moodify/shared/player/jam";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { getUserAvatarUrl } from "@/lib/cdn";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { useChatStore } from "@/stores/useChatStore";
import { jam } from "@/stores/useConnectStore";
import { useJamStore } from "@/stores/useJamStore";

/** Playback bar button: listening together with friends. */
export function JamButton({
  className,
  iconClassName,
}: {
  className?: string;
  iconClassName?: string;
}) {
  const { t } = useTranslation();
  const session = useJamStore((s) => s.session);
  const canUse = useAuthStore((s) => Boolean(s.user && !s.user.isAnonymous));
  if (!canUse) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className={cn(
            "relative hover:text-white hover:bg-transparent!",
            session ? "text-[#8b5cf6]" : "text-gray-400",
            className,
          )}
          title={t("jam.title")}
          aria-label={t("jam.title")}
        >
          <Users className={iconClassName} />
          {session && (
            <span className="absolute -right-1.5 -top-1.5 min-w-3.5 rounded-full bg-[#8b5cf6] px-1 text-center text-[9px] font-bold leading-3.5 text-white">
              {session.members.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      {/* As the devices menu: usable over the mobile player's modal drawer. */}
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={8}
        data-vaul-no-drag
        className="pointer-events-auto z-[80] max-h-[min(32rem,var(--radix-popover-content-available-height))] w-80 overflow-y-auto border-white/10 p-4"
      >
        {session ? <JamPanel session={session} /> : <StartJam />}
      </PopoverContent>
    </Popover>
  );
}

function StartJam() {
  const { t } = useTranslation();
  const [starting, setStarting] = useState(false);
  const start = () => {
    setStarting(true);
    void jam.create().finally(() => setStarting(false));
  };
  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-white">{t("jam.title")}</h3>
      <p className="text-sm text-zinc-400">{t("jam.about")}</p>
      <Button
        className="w-full bg-[#8b5cf6] text-white hover:bg-[#7c3aed]"
        disabled={starting}
        onClick={start}
      >
        {t("jam.start")}
      </Button>
    </div>
  );
}

function JamPanel({ session }: { session: JamSession }) {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.user?.id);
  const isHost = session.hostId === userId;
  const [copied, setCopied] = useState(false);

  const copyLink = () => {
    navigator.clipboard
      .writeText(`${window.location.origin}/jam/${session.code}`)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error(t("common.copyFailed")));
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="mb-2 text-sm font-semibold text-white">
          {t("jam.members", { count: session.members.length })}
        </h3>
        <ul className="space-y-1">
          {session.members.map((member) => (
            <li key={member.id} className="flex items-center gap-3 py-1">
              <Avatar className={cn("size-8", !member.online && "opacity-50")}>
                <AvatarImage src={getUserAvatarUrl(member)} />
                <AvatarFallback>{member.name[0]}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-white">
                  {member.name}
                  {member.id === userId && (
                    <span className="text-zinc-400"> ({t("jam.you")})</span>
                  )}
                </div>
                {(member.id === session.hostId || !member.online) && (
                  <div className="text-xs text-zinc-400">
                    {member.online ? t("jam.host") : t("jam.offline")}
                  </div>
                )}
              </div>
              {isHost && member.id !== userId && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 text-zinc-400 hover:text-white"
                  title={t("jam.remove", { name: member.name })}
                  aria-label={t("jam.remove", { name: member.name })}
                  onClick={() => jam.kick(member.id)}
                >
                  <X className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <Button variant="secondary" className="w-full" onClick={copyLink}>
        {copied ? <Check className="size-4" /> : <Link2 className="size-4" />}
        {copied ? t("common.linkCopied") : t("jam.copy")}
      </Button>

      <InviteFriends session={session} />

      {isHost && (
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm text-white">
              {t("jam.guestsControl")}
            </span>
            <span className="block text-xs text-zinc-400">
              {t("jam.guestsControlHint")}
            </span>
          </span>
          <Switch
            checked={session.guestsControl}
            onCheckedChange={(allowed) => jam.setGuestsControl(allowed)}
          />
        </label>
      )}

      <p className="text-xs text-zinc-500">{t("jam.sound")}</p>

      <Button
        variant="ghost"
        className="w-full text-red-400 hover:text-red-300"
        onClick={() => jam.leave()}
      >
        <LogOut className="size-4" />
        {t(isHost ? "jam.end" : "jam.leave")}
      </Button>
    </div>
  );
}

function InviteFriends({ session }: { session: JamSession }) {
  const { t } = useTranslation();
  const users = useChatStore((s) => s.users);
  const isLoading = useChatStore((s) => s.isLoading);
  const fetchUsers = useChatStore((s) => s.fetchUsers);
  const onlineUsers = useChatStore((s) => s.onlineUsers);
  const [invited, setInvited] = useState<string[]>([]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const invite = async (userId: string) => {
    if (await jam.invite(userId)) setInvited((ids) => [...ids, userId]);
  };
  const friends = users
    .filter((u) => !session.members.some((m) => m.id === u._id))
    .sort((a, b) => Number(onlineUsers.has(b._id)) - Number(onlineUsers.has(a._id)));

  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold text-white">
        {t("jam.inviteFriends")}
      </h3>
      {users.length === 0 && !isLoading && (
        <p className="text-xs text-zinc-400">{t("jam.noFriends")}</p>
      )}
      <ul className="max-h-40 overflow-y-auto">
        {friends.map((friend) => {
          const done = invited.includes(friend._id);
          return (
            <li key={friend._id}>
              <button
                type="button"
                disabled={done}
                onClick={() => void invite(friend._id)}
                aria-label={`${t("jam.invite")}: ${friend.fullName}`}
                className="flex w-full items-center gap-3 rounded-md p-1.5 text-left hover:bg-white/10 focus-visible:bg-white/10 focus:outline-none disabled:hover:bg-transparent"
              >
                <Avatar className="size-7">
                  <AvatarImage src={getUserAvatarUrl(friend)} />
                  <AvatarFallback>{friend.fullName[0]}</AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-white">
                    {friend.fullName}
                  </span>
                  {done && (
                    <span className="block text-xs text-zinc-400">
                      {t("jam.invitedShort")}
                    </span>
                  )}
                </span>
                {done ? (
                  <Check className="size-4 shrink-0 text-[#8b5cf6]" />
                ) : (
                  <UserPlus className="size-4 shrink-0 text-zinc-400" />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
