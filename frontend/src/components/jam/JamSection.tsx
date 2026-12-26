import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Link2,
  LogOut,
  Radio,
  UserPlus,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import type { JamSession } from "@moodify/shared/player/jam";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { getUserAvatarUrl } from "@/lib/cdn";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { useChatStore } from "@/stores/useChatStore";
import { jam } from "@/stores/useConnectStore";
import { useJamStore } from "@/stores/useJamStore";
import { usePlayerStore } from "@/stores/usePlayerStore";
import { useUIStore } from "@/stores/useUIStore";

/** Above the queue: starting a Jam, or who listens and its settings. */
export function JamSection() {
  const { t } = useTranslation();
  const session = useJamStore((s) => s.session);
  const expanded = useUIStore((s) => s.isJamExpanded);
  const setExpanded = useUIStore((s) => s.setIsJamExpanded);

  if (!session) {
    return <StartJam className="border-b border-white/10 p-3" />;
  }
  return (
    <section className="border-b border-white/10 p-3" aria-label={t("jam.title")}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-3 rounded-md p-1 text-left hover:bg-white/10 focus-visible:bg-white/10 focus:outline-none"
      >
        <JamMembers session={session} />
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-zinc-400 transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>
      {expanded && (
        <div className="px-1 pt-3">
          <JamPanel session={session} />
        </div>
      )}
    </section>
  );
}

/** Under the devices: the same start; a running Jam is shown above the queue. */
export function JamInDevices({ onOpenQueue }: { onOpenQueue: () => void }) {
  const session = useJamStore((s) => s.session);
  const setExpanded = useUIStore((s) => s.setIsJamExpanded);
  const className = "mt-2 border-t border-white/10 px-2 pb-2 pt-3";

  if (!session) {
    return <StartJam className={className} onStarted={onOpenQueue} />;
  }
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => {
          setExpanded(true);
          onOpenQueue();
        }}
        className="flex w-full items-center gap-3 rounded-md p-1 text-left hover:bg-white/10 focus-visible:bg-white/10 focus:outline-none"
      >
        <JamMembers session={session} />
        <ChevronRight className="size-4 shrink-0 text-zinc-400" />
      </button>
    </div>
  );
}

function JamMembers({ session }: { session: JamSession }) {
  const { t } = useTranslation();
  return (
    <>
      <span className="flex shrink-0 -space-x-2">
        {session.members.slice(0, 3).map((member) => (
          <Avatar key={member.id} className="size-7 ring-2 ring-[#0f0f0f]">
            <AvatarImage src={getUserAvatarUrl(member)} />
            <AvatarFallback>{member.name[0]}</AvatarFallback>
          </Avatar>
        ))}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[#a78bfa]">
          {t("jam.title")}
        </span>
        <span className="block truncate text-xs text-zinc-400">
          {t("jam.members", { count: session.members.length })}
        </span>
      </span>
    </>
  );
}

function StartJam({
  className,
  onStarted,
}: {
  className: string;
  onStarted?: () => void;
}) {
  const { t } = useTranslation();
  const canUse = useAuthStore((s) => Boolean(s.user && !s.user.isAnonymous));
  const hasSong = usePlayerStore((s) => Boolean(s.currentSong));
  const setExpanded = useUIStore((s) => s.setIsJamExpanded);
  const [starting, setStarting] = useState(false);
  // A Jam starts from what is playing.
  if (!canUse || !hasSong) return null;

  const start = async () => {
    setStarting(true);
    const started = await jam.create().finally(() => setStarting(false));
    if (!started) return;
    setExpanded(true);
    onStarted?.();
  };
  return (
    <div className={className}>
      <Button
        className="w-full bg-white/10 text-white hover:bg-white/20"
        disabled={starting}
        onClick={() => void start()}
      >
        <Radio className="size-4" />
        {t("jam.start")}
      </Button>
      <p className="mt-2 text-xs text-zinc-400">{t("jam.about")}</p>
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
