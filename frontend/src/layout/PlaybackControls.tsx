// src/layout/PlaybackControls.tsx

import {
  useEffect,
  useState,
  startTransition,
  memo,
  useCallback,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Drawer } from "vaul";
import { useDominantColor } from "@/hooks/useDominantColor";
import { useHeldBlend } from "@/hooks/useBlend";
import { useHeldValue } from "@/hooks/useHeldValue";
import { usePlayerStore } from "../stores/usePlayerStore";
import { useMyPlaylists } from "@/hooks/queries";
import { Button } from "../components/ui/button";
import { useAudioSettingsStore, resolvePlaybackRate } from "../lib/webAudio";
import { webAudioFxSupported } from "@/lib/platform";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Maximize,
  Minimize,
  Share,
  Shuffle,
  Sparkles,
} from "lucide-react";
import { DesktopFullScreenPlayer } from "./DesktopFullScreenPlayer";
import { RightPanel } from "./RightPanel";
import { SaveSongToLibraryControl } from "./SaveSongToLibraryControl";
import Repeat from "@/components/ui/repeat-icon";
import { CoverDominantBackdrop } from "@/components/CoverDominantBackdrop";
import { CoverImage } from "@/components/CoverImage";
import { buildMediaSessionArtwork } from "@/lib/imageUrl";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";

import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume,
  Volume1,
  Volume2,
  VolumeX,
  ChevronDown,
  Mic2,
  Waves,
  List,
  AudioLines,
  Loader2,
  MonitorSpeaker,
} from "lucide-react";
import { Slider } from "../components/ui/slider";
import { Tooltip, TOOLTIP_SURFACE } from "../components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useChatStore } from "../stores/useChatStore";
import {
  shownModes,
  showsSparkles,
  type Blend,
} from "@moodify/shared/player/blend";
import { selectRemoteDevice } from "@moodify/shared/player/connect";
import { useConnectStore } from "../stores/useConnectStore";
import {
  ConnectDevicesButton,
  RemoteDeviceBar,
} from "@/components/ConnectDevices";
import { peekNextSong } from "@moodify/shared/player/peekNextSong";
import { isInJam } from "@moodify/shared/player/jam";
import { useJamStore } from "@/stores/useJamStore";

import { getArtistNames } from "@/lib/utils";
import { useUIStore, type RightPanelView } from "@/stores/useUIStore";
import { useOfflineStore } from "@/stores/useOfflineStore";
import { useAuthStore } from "../stores/useAuthStore";
import { QueueDrawer } from "@/components/queue/QueueDrawer";
import Repeat1 from "@/components/ui/repeat-one-icon";

const formatTime = (seconds: number) => {
  if (isNaN(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${minutes}:${remainingSeconds.toString().padStart(2, "0")}`;
};

interface LyricLine {
  time: number;
  text: string;
}

const parseLrc = (lrcContent: string): LyricLine[] => {
  const lines = lrcContent.split("\n");
  const parsedLyrics: LyricLine[] = [];

  lines.forEach((line) => {
    const timeMatch = line.match(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/);
    if (timeMatch) {
      const minutes = parseInt(timeMatch[1], 10);
      const seconds = parseInt(timeMatch[2], 10);
      const milliseconds = parseInt(timeMatch[3].padEnd(3, "0"), 10);
      const timeInSeconds = minutes * 60 + seconds + milliseconds / 1000;
      const text = line.replace(/\[.*?\]/g, "").trim();
      parsedLyrics.push({ time: timeInSeconds, text });
    }
  });

  parsedLyrics.sort((a, b) => a.time - b.time);
  return parsedLyrics;
};

const MiniPlayerSeekIndicator = memo(function MiniPlayerSeekIndicator() {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const pct = duration > 0 ? (currentTime / duration) * 100 : 0;
  return (
    <div className="absolute left-0 right-0 bottom-0 z-10 h-[2px] bg-white/15">
      <div
        className="h-full bg-white transition-all duration-100"
        style={{ width: `${pct || 0}%` }}
      />
    </div>
  );
});

/** An icon button of the desktop bar: `label` is its name and its tooltip. */
const BarButton = ({
  label,
  tooltip,
  ...props
}: ComponentProps<typeof Button> & { label: string; tooltip?: ReactNode }) => (
  <Tooltip content={tooltip ?? label}>
    <Button size="icon" variant="ghost" aria-label={label} {...props} />
  </Tooltip>
);

/** Tooltip of the next button: the song it switches to, when that is known. */
const NextSongPreview = () => {
  const { t } = useTranslation();
  const next = usePlayerStore((s) =>
    // As in playNext: a skip turns repeat one into repeat all.
    peekNextSong(s.repeatMode === "one" ? { ...s, repeatMode: "all" } : s),
  );
  if (!next) return t("mobile.next");
  return (
    <div className="flex items-center gap-2 py-0.5">
      <CoverImage
        entity={next}
        size="thumb"
        defaultUrl={CDN_DEFAULT_ALBUM_COVER}
        alt=""
        className="size-9 shrink-0 rounded object-cover"
      />
      <div className="min-w-0">
        <p className="truncate font-medium">{next.title}</p>
        <p className="truncate text-zinc-400">{getArtistNames(next.artist)}</p>
      </div>
    </div>
  );
};

const SeekSlider = memo(function SeekSlider({
  variant = "desktop",
  held = null,
}: {
  variant?: "desktop" | "drawer";
  /** An AutoMix blend before its drop: the outgoing track, at its end. */
  held?: Blend | null;
}) {
  const currentTime = usePlayerStore((s) =>
    held ? held.duration : s.currentTime,
  );
  const duration = usePlayerStore((s) => (held ? held.duration : s.duration));
  const seekToTime = usePlayerStore((s) => s.seekToTime);
  const sliderWrapRef = useRef<HTMLDivElement>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [previewTime, setPreviewTime] = useState<number | null>(null);
  const [tooltipX, setTooltipX] = useState(0);
  const [isHovering, setIsHovering] = useState(false);

  const max = duration || 100;
  const enableHoverPreview = variant === "desktop";
  const showTooltip =
    enableHoverPreview &&
    duration > 0 &&
    previewTime !== null &&
    (isScrubbing || isHovering);
  const sliderValue =
    isScrubbing && previewTime !== null ? previewTime : currentTime;
  const displayedCurrentTime =
    isScrubbing && previewTime !== null ? previewTime : currentTime;

  const setPreviewFromClientX = useCallback(
    (clientX: number) => {
      const el = sliderWrapRef.current;
      if (!el || duration <= 0) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      const time = Math.round(ratio * duration);
      setPreviewTime(time);
      setTooltipX(ratio * rect.width);
    },
    [duration],
  );

  const setPreviewFromTime = useCallback(
    (time: number) => {
      const el = sliderWrapRef.current;
      if (!el || duration <= 0) return;
      const clamped = Math.max(0, Math.min(duration, time));
      setPreviewTime(clamped);
      setTooltipX((clamped / duration) * el.getBoundingClientRect().width);
    },
    [duration],
  );

  const handleSeekCommit = useCallback(
    (time: number) => {
      // The next track plays already: a place in this one means nothing.
      if (!held) seekToTime(time);
      setIsScrubbing(false);
      setPreviewTime(null);
    },
    [seekToTime, held],
  );

  const sliderNode = (
    <div
      ref={sliderWrapRef}
      className={`${variant === "drawer" ? "relative w-full" : "relative flex-1 min-w-0"} ${held ? "pointer-events-none" : ""}`}
      onMouseEnter={enableHoverPreview ? () => setIsHovering(true) : undefined}
      onMouseMove={
        enableHoverPreview
          ? (e) => {
              if (duration <= 0) return;
              setPreviewFromClientX(e.clientX);
            }
          : undefined
      }
      onMouseLeave={
        enableHoverPreview
          ? () => {
              setIsHovering(false);
              if (!isScrubbing) {
                setPreviewTime(null);
              }
            }
          : undefined
      }
    >
      {showTooltip && previewTime !== null && (
        <div
          className={`absolute bottom-full mb-2 z-20 pointer-events-none -translate-x-1/2 px-1.5 py-0.5 text-[11px] font-mono tabular-nums ${TOOLTIP_SURFACE}`}
          style={{ left: tooltipX }}
        >
          {formatTime(previewTime)}
          <span className="absolute left-1/2 top-full -translate-x-1/2 border-x-5 border-t-5 border-x-transparent border-t-zinc-800" />
        </div>
      )}
      <Slider
        value={[sliderValue]}
        max={max}
        step={1}
        className={
          variant === "drawer"
            ? "w-full hover:cursor-grab active:cursor-grabbing"
            : "w-full hover:cursor-pointer"
        }
        onPointerDown={() => setIsScrubbing(true)}
        onValueChange={(value) => {
          setIsScrubbing(true);
          setPreviewFromTime(value[0]);
        }}
        onValueCommit={(value) => handleSeekCommit(value[0])}
        // Radix skips onValueCommit when the value did not change (click on the
        // thumb), and on arrow keys calls it before onValueChange.
        onLostPointerCapture={() => setIsScrubbing(false)}
        onKeyUp={() => setIsScrubbing(false)}
      />
    </div>
  );

  if (variant === "drawer") {
    return (
      <div className="w-full flex flex-col gap-2 mb-2 px-2">
        {sliderNode}
        <div className="w-full flex items-center justify-between">
          <div className="text-xs text-zinc-400 font-mono tabular-nums">
            {formatTime(displayedCurrentTime)}
          </div>
          <div className="text-xs text-zinc-400 font-mono tabular-nums">
            {formatTime(duration)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 w-full">
      <div className="text-xs text-zinc-400 font-mono tabular-nums">
        {formatTime(currentTime)}
      </div>
      {sliderNode}
      <div className="text-xs text-zinc-400 font-mono tabular-nums">
        {formatTime(duration)}
      </div>
    </div>
  );
});

const DrawerSeekBlock = memo(function DrawerSeekBlock() {
  return <SeekSlider variant="drawer" />;
});

const DesktopSeekRow = memo(function DesktopSeekRow({
  held,
}: {
  held: Blend | null;
}) {
  return <SeekSlider variant="desktop" held={held} />;
});

const DrawerLyricsPreviewBlock = memo(function DrawerLyricsPreviewBlock({
  lyrics,
  lyricsBgColor,
  onOpenFullscreenLyrics,
}: {
  lyrics: LyricLine[];
  lyricsBgColor: string;
  onOpenFullscreenLyrics: () => void;
}) {
  const { t } = useTranslation();
  const currentTime = usePlayerStore((s) => s.currentTime);
  return (
    <div
      className="w-full px-4 mx-auto mt-0 mb-4 flex-shrink-0 cursor-pointer animate-in slide-in-from-bottom-8 fade-in duration-700 ease-out"
      onClick={(e) => {
        e.stopPropagation();
        onOpenFullscreenLyrics();
      }}
    >
      <div
        className="w-full rounded-2xl p-4 sm:p-6 shadow-xl relative overflow-hidden"
        style={{
          backgroundColor: lyricsBgColor,
          backgroundImage:
            "linear-gradient(rgba(0,0,0,0.25), rgba(0,0,0,0.25))",
        }}
      >
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-base font-bold text-white">
            {t("player.lyricsPreview", "Lyrics")}
          </h3>
          <div className="text-[10px] font-bold px-1.5 py-1.5 bg-black/20 rounded-full text-white uppercase tracking-wider border border-white/10">
            <Maximize className="size-5" />
          </div>
        </div>

        <div className="w-full text-left relative">
          {(() => {
            const preview = lyrics.slice(0, 5);

            return preview.map((line, index) => {
              const isActive =
                currentTime >= line.time &&
                (index === preview.length - 1 ||
                  (lyrics[index + 1] !== undefined &&
                    currentTime < lyrics[index + 1].time));

              return (
                <p
                  key={index}
                  className={`py-1 text-lg sm:text-xl font-bold transition-all duration-300
                    ${isActive ? "text-white" : "text-white mix-blend-overlay"}`}
                >
                  {line.text}
                </p>
              );
            });
          })()}
        </div>
      </div>
    </div>
  );
});

/** Isolated: updates lock screen / control center position without re-rendering the whole bar. */
function MediaSessionPositionSync() {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const { playbackRateEnabled, playbackRatePreset, playbackRate } =
    useAudioSettingsStore();
  const inJam = useJamStore(isInJam);

  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !("mediaSession" in navigator) ||
      !("setPositionState" in navigator.mediaSession)
    ) {
      return;
    }
    if (!currentSong) return;

    const safeDuration =
      Number.isFinite(duration) && duration > 0
        ? duration
        : Number.isFinite(currentSong.duration) && currentSong.duration > 0
          ? currentSong.duration
          : null;
    if (safeDuration == null) return;

    const rate = inJam
      ? 1
      : resolvePlaybackRate(playbackRateEnabled, playbackRatePreset, playbackRate);
    const safePosition = Math.min(
      Math.max(0, Number.isFinite(currentTime) ? currentTime : 0),
      safeDuration,
    );

    try {
      navigator.mediaSession.setPositionState({
        duration: safeDuration,
        playbackRate: rate > 0 ? rate : 1,
        position: safePosition,
      });
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    } catch (e) {
      console.warn("mediaSession.setPositionState failed", e);
    }
  }, [
    currentTime,
    duration,
    isPlaying,
    currentSong,
    playbackRateEnabled,
    playbackRatePreset,
    playbackRate,
    inJam,
  ]);

  return null;
}

/** On the queue button during a Jam: how many listen. */
function JamCount() {
  const count = useJamStore((s) => s.session?.members.length);
  if (!count) return null;
  return (
    <span className="absolute -right-1.5 -top-1.5 min-w-3.5 rounded-full bg-primary px-1 text-center text-[9px] font-bold leading-3.5 text-white">
      {count}
    </span>
  );
}

const PlaybackControls = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isIosDevice, isChatConversationOpen: isChatConversation } =
    useUIStore();
  const user = useAuthStore((s) => s.user);
  const isOffline = useOfflineStore((s) => s.isOffline);

  const currentSong = usePlayerStore((s) => s.currentSong);
  // Offline only a downloaded instrumental can play.
  const stemBlocked = useOfflineStore(
    (s) =>
      s.isOffline &&
      !(
        currentSong?.instrumentalAudioUrl &&
        s.downloadedStemUrls.has(currentSong.instrumentalAudioUrl)
      ),
  );
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrevious = usePlayerStore((s) => s.playPrevious);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const setRepeatMode = usePlayerStore((s) => s.setRepeatMode);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const isAutoplayActive = usePlayerStore((s) => s.isAutoplayActive);
  const isFullScreenPlayerOpen = usePlayerStore(
    (s) => s.isFullScreenPlayerOpen,
  );
  const isMobileLyricsFullScreen = usePlayerStore(
    (s) => s.isMobileLyricsFullScreen,
  );
  // The full screen lyrics drawer is mobile only: when the window grows past the
  // breakpoint, both it and the player drawer turn into this one view.
  const isDesktopFullScreenOpen =
    isFullScreenPlayerOpen || isMobileLyricsFullScreen;
  // AutoMix: the bar changes on the drop, with the full screen player above it.
  const { held: heldBlend } = useHeldBlend();
  const held = isDesktopFullScreenOpen ? heldBlend : null;
  const barSong = held?.from ?? currentSong;
  const isAutoplayShown = usePlayerStore(
    (s) => shownModes(s, held).isAutoplayActive,
  );
  const effectiveShuffleMode = usePlayerStore(
    (s) => shownModes(s, held).shuffleMode,
  );
  const effectiveRepeatMode = usePlayerStore(
    (s) => shownModes(s, held).repeatMode,
  );
  const showSparkles = usePlayerStore((s) => showsSparkles(held?.before ?? s));
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const queueLength = usePlayerStore((s) => s.queue.length);

  const isNextDisabled =
    !currentSong || (isAutoplayActive && currentIndex >= queueLength - 1);
  const isPrevDisabled =
    !currentSong || (isAutoplayActive && currentIndex <= 0);
  const shuffleTitle =
    effectiveShuffleMode === "smart"
      ? t("player.smartShuffle")
      : effectiveShuffleMode === "regular"
        ? t("player.shuffleOn")
        : t("player.shuffleOff");
  const setIsFullScreenPlayerOpen = usePlayerStore(
    (s) => s.setIsFullScreenPlayerOpen,
  );
  const isDesktopLyricsOpen = usePlayerStore((s) => s.isDesktopLyricsOpen);
  const setIsDesktopLyricsOpen = usePlayerStore(
    (s) => s.setIsDesktopLyricsOpen,
  );
  const setIsMobileLyricsFullScreen = usePlayerStore(
    (s) => s.setIsMobileLyricsFullScreen,
  );
  const remoteDevice = useConnectStore(selectRemoteDevice);
  const localVolume = usePlayerStore((s) => s.masterVolume);
  const remoteVolume = useConnectStore((s) => s.volume);
  const masterVolume = remoteDevice ? remoteVolume : localVolume;
  const isVolumeFixed = remoteDevice !== null && !remoteDevice.supportsVolume;
  /** The playing device's: this one may be Safari, or the other one. */
  const reverbSupported = remoteDevice?.supportsEffects ?? webAudioFxSupported;
  const setMasterVolume = usePlayerStore((s) => s.setMasterVolume);
  const instrumentalMode = usePlayerStore((s) => s.instrumentalMode);
  const isInstrumentalLoading = usePlayerStore((s) => s.isInstrumentalLoading);
  const toggleInstrumental = usePlayerStore((s) => s.toggleInstrumental);

  const { reverbEnabled, reverbMix, setReverbEnabled, setReverbMix } =
    useAudioSettingsStore();

  useMyPlaylists();

  const [previousMasterVolume, setPreviousMasterVolume] =
    useState(masterVolume);

  const [isCompactView, setIsCompactView] = useState(false);
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [isQueueDrawerOpen, setIsQueueDrawerOpen] = useState(false);

  const rightPanel = useUIStore((s) => s.rightPanel);
  const openShareDialog = useUIStore((s) => s.openShareDialog);
  const setRightPanel = useUIStore((s) => s.setRightPanel);
  // Over the full screen player, which starts without a panel.
  const isFullScreenLyricsHidden = useUIStore(
    (s) => s.isFullScreenLyricsHidden,
  );
  const toggleFullScreenLyrics = useUIStore((s) => s.toggleFullScreenLyrics);
  const [fullScreenPanel, setFullScreenPanel] = useState<RightPanelView | null>(
    null,
  );

  const { resolveAccentColor } = useDominantColor();
  const headerAlbumTitle = useHeldValue(currentSong?.albumTitle);
  const [lyricsBgColor, setLyricsBgColor] = useState<string>("#27272a");

  useEffect(() => {
    if (currentSong) {
      setLyricsBgColor(resolveAccentColor(currentSong.coverAccentHex));
    }
  }, [currentSong, currentSong?.coverAccentHex, resolveAccentColor]);

  useEffect(() => {
    if ("mediaSession" in navigator) {
      if (!currentSong) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = "none";
        navigator.mediaSession.setActionHandler("play", null);
        navigator.mediaSession.setActionHandler("pause", null);
        navigator.mediaSession.setActionHandler("nexttrack", null);
        navigator.mediaSession.setActionHandler("previoustrack", null);
        navigator.mediaSession.setActionHandler("seekto", null);
        navigator.mediaSession.setActionHandler("seekforward", null);
        navigator.mediaSession.setActionHandler("seekbackward", null);
        return;
      }

      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentSong.title,
        artist: getArtistNames(
          Array.isArray(currentSong.artist) ? currentSong.artist : [],
          [],
        ),
        album: currentSong.albumTitle || "",
        artwork: buildMediaSessionArtwork(currentSong),
      });

      navigator.mediaSession.setActionHandler("play", () => togglePlay());
      navigator.mediaSession.setActionHandler("pause", () => togglePlay());
      navigator.mediaSession.setActionHandler("nexttrack", () => playNext());
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        const { currentTime, seekToTime, playPrevious } =
          usePlayerStore.getState();
        if (currentTime > 3) {
          seekToTime(0);
        } else {
          void playPrevious();
        }
      });

      navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (details.seekTime != null) {
          usePlayerStore.getState().seekToTime(details.seekTime);
        }
      });
      navigator.mediaSession.setActionHandler("seekforward", (details) => {
        const { currentTime, seekToTime } = usePlayerStore.getState();
        const newTime = currentTime + (details.seekOffset || 10);
        seekToTime(newTime);
      });
      navigator.mediaSession.setActionHandler("seekbackward", (details) => {
        const { currentTime, seekToTime } = usePlayerStore.getState();
        const newTime = currentTime - (details.seekOffset || 10);
        seekToTime(newTime);
      });
    }
  }, [currentSong, isPlaying, playNext, playPrevious, togglePlay]);

  useEffect(() => {
    const checkScreenSize = () => {
      const isCompact = window.innerWidth < 1024;
      setIsCompactView(isCompact);
    };
    checkScreenSize();
    window.addEventListener("resize", checkScreenSize);
    return () => window.removeEventListener("resize", checkScreenSize);
  }, []);

  useEffect(() => {
    if (!currentSong) {
      setLyrics([]);
      return;
    }
    const raw = currentSong.lyrics;
    if (typeof raw !== "string" || !raw) {
      setLyrics([]);
      return;
    }

    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      startTransition(() => {
        if (!cancelled) setLyrics(parseLrc(raw));
      });
    };

    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(apply, { timeout: 500 });
      return () => {
        cancelled = true;
        cancelIdleCallback(id);
      };
    }

    const id = window.setTimeout(apply, 0);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [currentSong?._id, currentSong?.lyrics]);

  const toggleRepeatMode = () => {
    if (isAutoplayActive) return;
    if (repeatMode === "off") {
      setRepeatMode("all");
    } else if (repeatMode === "all") {
      setRepeatMode("one");
    } else {
      setRepeatMode("off");
    }
  };

  const openDrawerLyricsFullscreen = useCallback(() => {
    setIsMobileLyricsFullScreen(true);
    setIsFullScreenPlayerOpen(false);
  }, [setIsMobileLyricsFullScreen, setIsFullScreenPlayerOpen]);

  const shownPanel = isDesktopFullScreenOpen ? fullScreenPanel : rightPanel;
  const togglePanel = (view: RightPanelView) => {
    const next = shownPanel === view ? null : view;
    if (isDesktopFullScreenOpen) setFullScreenPanel(next);
    else setRightPanel(next);
  };

  const closeDesktopFullScreen = useCallback(() => {
    setFullScreenPanel(null);
    setIsMobileLyricsFullScreen(false);
    setIsFullScreenPlayerOpen(false);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [setIsMobileLyricsFullScreen, setIsFullScreenPlayerOpen]);

  const openDesktopFullScreen = useCallback(async () => {
    setIsFullScreenPlayerOpen(true);
    try {
      // The whole document, so menus and dialogs portaled to body stay visible.
      await document.documentElement.requestFullscreen?.();
    } catch {
      return; // Refused by the browser: the player still fills the window.
    }
    // Closed again while the browser was still switching.
    if (
      !usePlayerStore.getState().isFullScreenPlayerOpen &&
      document.fullscreenElement
    ) {
      void document.exitFullscreen().catch(() => {});
    }
  }, [setIsFullScreenPlayerOpen]);

  const handleQueueDrawerOpenChange = useCallback(
    (open: boolean) => {
      setIsQueueDrawerOpen(open);
      if (open) {
        setIsFullScreenPlayerOpen(false);
      }
    },
    [setIsFullScreenPlayerOpen],
  );

  // Again after a reconnect: the server forgets a disconnected socket's song.
  const isSocketConnected = useChatStore((state) => state.isConnected);
  const isRemote = remoteDevice !== null;
  useEffect(() => {
    const socket = useChatStore.getState().socket;
    if (socket) {
      // The device that plays reports it.
      const songIdToSend =
        currentSong && isPlaying && !isRemote ? currentSong._id : null;
      socket.emit("update_activity", { songId: songIdToSend });
    }
  }, [isPlaying, currentSong, isSocketConnected, isRemote]);

  const toggleMute = () => {
    if (masterVolume > 0) {
      setPreviousMasterVolume(masterVolume);
      setMasterVolume(0);
    } else {
      setMasterVolume(previousMasterVolume);
    }
  };

  const renderVolumeIcon = () => {
    if (masterVolume === 0) return <VolumeX className="size-5 md:size-4.5" />;
    if (masterVolume <= 33) return <Volume className="size-5 md:size-4.5" />;
    if (masterVolume <= 66) return <Volume1 className="size-5 md:size-4.5" />;
    return <Volume2 className="size-5 md:size-4.5" />;
  };

  const handleArtistClick = (artistId: string) => {
    navigate(`/artists/${artistId}`);
    closeDesktopFullScreen();
  };

  const handleAlbumClick = (albumId: string) => {
    navigate(`/albums/${albumId}`);
    closeDesktopFullScreen();
  };

  if (!currentSong) {
    if (isCompactView) return null;

    return (
      <footer
        className={`h-20 bg-[#0f0f0f] border-t border-[#2a2a2a] px-4 z-40 overflow-hidden
          ${isCompactView && isFullScreenPlayerOpen ? "hidden" : ""}`}
      >
        <div className="flex items-center justify-center h-full text-zinc-400">
          {t("player.noSong")}
        </div>
      </footer>
    );
  }

  return (
    <>
      <MediaSessionPositionSync />
      {isCompactView ? (
        <>
          {!isFullScreenPlayerOpen && !isChatConversation && (
            <footer className="fixed bottom-22 left-0 right-0 h-14 sm:h-16 mx-1 mb-[4px] rounded-md px-3 sm:px-4 z-[60] overflow-hidden isolate flex items-center">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 rounded-md"
                style={{ backgroundColor: lyricsBgColor }}
              />
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 rounded-md bg-black/60"
              />
              <div className="relative z-10 flex w-full min-w-0 flex-1 items-center justify-between gap-3">
                <div
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
                  onClick={() => setIsFullScreenPlayerOpen(true)}
                >
                  <div className="relative h-10 w-10 flex-shrink-0 overflow-hidden rounded-md">
                    <CoverImage
                      entity={currentSong}
                      size="thumb"
                      defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                      alt={currentSong.title}
                      className="h-full w-full object-cover"
                      loading="eager"
                    />
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="truncate text-sm font-medium text-white">
                      {currentSong.title}
                    </div>
                    {remoteDevice ? (
                      <div className="flex min-w-0 items-center gap-1 text-xs text-violet-400">
                        <MonitorSpeaker className="size-3.5 shrink-0" />
                        <span className="truncate">{remoteDevice.name}</span>
                      </div>
                    ) : (
                    <div className="flex min-w-0 items-center gap-1 truncate text-xs text-zinc-400">
                      {showSparkles && (
                        <Sparkles
                          className="size-3.5 shrink-0 text-primary"
                          aria-hidden
                        />
                      )}
                      <span className="truncate">
                        {Array.isArray(currentSong.artist)
                          ? currentSong.artist.map((artist, index) => (
                              <span key={artist._id}>
                                {artist.name}
                                {index < currentSong.artist.length - 1 && ", "}
                              </span>
                            ))
                          : "Unknown Artist"}
                      </span>
                    </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-shrink-0 items-center gap-2">
                  <SaveSongToLibraryControl
                    song={currentSong}
                    className="size-5.5"
                    iconClassName="size-5.5"
                    disabled={!user || isOffline}
                  />
                  <Button
                    size="icon"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black hover:bg-white/90 sm:h-10 sm:w-10"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePlay();
                    }}
                  >
                    {isPlaying ? (
                      <Pause className="h-5 w-5 fill-current sm:h-6 sm:w-6" />
                    ) : (
                      <Play className="h-5 w-5 fill-current sm:h-6 sm:w-6" />
                    )}
                  </Button>
                </div>
              </div>

              <MiniPlayerSeekIndicator />
            </footer>
          )}

          <Drawer.Root
            open={isFullScreenPlayerOpen}
            onOpenChange={setIsFullScreenPlayerOpen}
          >
            <Drawer.Portal>
              <Drawer.Overlay className="fixed bg-black/40 z-[70] max-w-none " />
              <Drawer.Content
                aria-describedby={undefined}
                className="isolate bg-zinc-950 flex flex-col w-auto max-w-none h-full max-h-[100%] mt-24 min-w-screen overflow-hidden fixed bottom-0 left-0 right-0 z-[70]"
              >
                <CoverDominantBackdrop accentColor={lyricsBgColor} />

                <div className="relative z-10 flex flex-1 min-h-0 w-full mx-auto flex-col overflow-auto hide-scrollbar">
                  <Drawer.Title className="sr-only">
                    {currentSong?.title || t("player.nowPlaying")} -{" "}
                    {getArtistNames(
                      Array.isArray(currentSong.artist)
                        ? currentSong.artist
                        : [],
                      [],
                    )}
                  </Drawer.Title>
                  <div className="flex justify-between items-center mb-4 flex-shrink-0 mt-2 px-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setIsFullScreenPlayerOpen(false)}
                      className="text-zinc-400 hover:text-white"
                    >
                      <ChevronDown className="size-6" />
                    </Button>
                    <button
                      onClick={() => {
                        if (currentSong?.albumId) {
                          handleAlbumClick(currentSong.albumId);
                        }
                      }}
                      className="text-sm font-semibold text-zinc-400 uppercase hover:underline focus:outline-none focus:underline"
                    >
                      {headerAlbumTitle || t("player.nowPlaying")}
                    </button>
                    <div className="w-10 h-10"></div>
                  </div>

                  <div className="flex-1 flex flex-col items-center overflow-y-auto w-full hide-scrollbar">
                    <div className="flex flex-col items-center justify-center px-4 py-8 pb-0 flex-shrink-0 w-full">
                      {currentSong ? (
                        <CoverImage
                          entity={currentSong}
                          size="large"
                          defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                          alt={currentSong.title}
                          className="w-full max-w-md aspect-square object-cover rounded-lg shadow-2xl mb-10"
                          loading="eager"
                        />
                      ) : (
                        <div className="w-full max-w-md aspect-square bg-zinc-800 rounded-lg flex items-center justify-center text-zinc-500 mb-8">
                          {t("player.noSong")}
                        </div>
                      )}

                      <div className="flex justify-between items-center w-full mb-4 px-2">
                        <div className="flex flex-col text-left min-w-0 flex-1">
                          <button
                            onClick={() => {
                              if (currentSong?.albumId) {
                                handleAlbumClick(currentSong.albumId);
                              }
                            }}
                            className="text-2xl font-bold text-white mb-0 text-left hover:underline focus:outline-none focus:underline truncate"
                          >
                            {currentSong?.title || t("player.noSong")}
                          </button>
                          <p className="text-zinc-400 text-base truncate mb-1 flex items-center gap-1 min-w-0">
                            {showSparkles && (
                              <Sparkles
                                className="size-3.5 shrink-0 text-primary"
                                aria-hidden
                              />
                            )}
                            <span className="truncate">
                              {Array.isArray(currentSong.artist)
                                ? currentSong.artist.map((artist, index) => (
                                    <span key={artist._id}>
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleArtistClick(artist._id);
                                        }}
                                        className="hover:underline focus:outline-none focus:underline"
                                      >
                                        {artist.name}
                                      </button>
                                      {index < currentSong.artist.length - 1 &&
                                        ", "}
                                    </span>
                                  ))
                                : "Unknown Artist"}
                            </span>
                          </p>
                        </div>
                        {currentSong && (
                          <div className="flex-shrink-0 ml-2 flex items-center gap-2">
                            <SaveSongToLibraryControl
                              song={currentSong}
                              iconClassName="size-7"
                              disabled={!user || isOffline}
                            />
                          </div>
                        )}
                      </div>

                      <DrawerSeekBlock />

                      <div className="flex items-center justify-between w-full mb-6 px-2">
                        <Button
                          size="icon"
                          variant="ghost"
                          className={`hover:text-white ${
                            effectiveShuffleMode !== "off"
                              ? "text-primary"
                              : "text-zinc-400"
                          }`}
                          onClick={toggleShuffle}
                          disabled={isAutoplayShown}
                          title={shuffleTitle}
                        >
                          <div className="relative flex flex-col items-center justify-center">
                            <Shuffle className="size-5.5" />
                            {effectiveShuffleMode === "smart" && (
                              <div className="absolute right-3 -bottom-1 w-1 h-1 rounded-full bg-primary" />
                            )}
                          </div>
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="hover:text-white text-zinc-400"
                          disabled={isPrevDisabled}
                          onClick={() => {
                            const { currentTime, seekToTime, playPrevious } =
                              usePlayerStore.getState();
                            if (currentTime > 3) {
                              seekToTime(0);
                            } else {
                              void playPrevious();
                            }
                          }}
                        >
                          <SkipBack className="size-6 fill-current" />
                        </Button>
                        <Button
                          size="icon"
                          className="bg-white hover:bg-white/90 text-black rounded-full h-16 w-16"
                          onClick={togglePlay}
                        >
                          {isPlaying ? (
                            <Pause className="size-6 fill-current" />
                          ) : (
                            <Play className="size-6 fill-current" />
                          )}
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="hover:text-white text-zinc-400"
                          onClick={playNext}
                          disabled={isNextDisabled}
                        >
                          <SkipForward className="size-6 fill-current" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className={`hover:text-white ${
                            effectiveRepeatMode !== "off"
                              ? "text-primary"
                              : "text-zinc-400"
                          }`}
                          onClick={toggleRepeatMode}
                          disabled={isAutoplayShown}
                          title={t("player.toggleRepeat")}
                        >
                          {effectiveRepeatMode === "one" ? (
                            <Repeat1 className="size-6" />
                          ) : (
                            <Repeat className="size-6" />
                          )}
                        </Button>
                      </div>

                      <div className="flex items-center justify-between w-full pb-4 px-2">
                        <div className="flex items-center justify-start gap-2">
                          {reverbSupported && (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className={`hover:text-white ${
                                    reverbEnabled
                                      ? "text-primary"
                                      : "text-zinc-400"
                                  }`}
                                  title={t("player.reverb")}
                                  disabled={!currentSong || !reverbEnabled}
                                  onClick={() => {
                                    if (!reverbEnabled) setReverbEnabled(true);
                                  }}
                                >
                                  <Waves className="h-5 w-5" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent
                                side="top"
                                align="center"
                                className="z-70 w-48 p-3"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <DropdownMenuItem className="focus:bg-transparent">
                                  <div className="flex items-center w-full gap-2">
                                    <span className="text-sm text-zinc-400 w-8 mr-4">
                                      {t("player.reverb")}
                                    </span>
                                    <Slider
                                      value={[reverbMix * 100]}
                                      max={100}
                                      step={1}
                                      className="flex-1 hover:cursor-grab active:cursor-grabbing"
                                      onValueChange={(value) =>
                                        setReverbMix(value[0] / 100)
                                      }
                                    />
                                  </div>
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                          <Button
                            size="icon"
                            variant="ghost"
                            className={`hover:text-white ${
                              instrumentalMode && !stemBlocked
                                ? "text-primary"
                                : "text-zinc-400"
                            } ${!user || stemBlocked ? "opacity-50 cursor-not-allowed" : ""}`}
                            disabled={
                  !currentSong || !user || isInstrumentalLoading || stemBlocked
                }
                            title={
                              stemBlocked
                                ? t("offline.unavailable")
                                : !user
                                ? t("auth.loginRequired")
                                : isInstrumentalLoading
                                  ? t("player.instrumentalGenerating")
                                  : t("player.instrumental")
                            }
                            onClick={() => void toggleInstrumental()}
                          >
                            {isInstrumentalLoading ? (
                              <Loader2 className="h-5 w-5 animate-spin" />
                            ) : (
                              <AudioLines className="h-5 w-5" />
                            )}
                          </Button>
                        </div>

                        <div className="flex items-center gap-2 justify-end">
                          <ConnectDevicesButton
                            className="h-8 w-8"
                            iconClassName="size-5"
                            onOpenQueue={() => handleQueueDrawerOpenChange(true)}
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            className="hover:text-white text-zinc-400"
                            title={t("player.share")}
                            onClick={() =>
                              openShareDialog({
                                type: "song",
                                id: currentSong._id,
                                title: currentSong.title,
                                subtitle: getArtistNames(currentSong.artist),
                                images: currentSong.images,
                              })
                            }
                          >
                            <Share className="size-5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="relative text-zinc-400 hover:text-white h-8 w-8"
                            onClick={() => handleQueueDrawerOpenChange(true)}
                            title={t("player.queue.title")}
                          >
                            <List className="size-5" />
                            <JamCount />
                          </Button>
                        </div>
                      </div>
                    </div>
                    {currentSong?.lyrics !== "" && lyrics.length > 0 && (
                      <DrawerLyricsPreviewBlock
                        lyrics={lyrics}
                        lyricsBgColor={lyricsBgColor}
                        onOpenFullscreenLyrics={openDrawerLyricsFullscreen}
                      />
                    )}
                    <div className="h-20 w-full flex-shrink-0"></div>
                  </div>
                </div>
              </Drawer.Content>
            </Drawer.Portal>
          </Drawer.Root>
        </>
      ) : (
        <>
        {isDesktopFullScreenOpen && (
          <DesktopFullScreenPlayer
            song={currentSong}
            accentColor={lyricsBgColor}
            onClose={closeDesktopFullScreen}
            onAlbumClick={handleAlbumClick}
            onArtistClick={handleArtistClick}
            panel={
              fullScreenPanel && (
                <RightPanel
                  view={fullScreenPanel}
                  onViewChange={setFullScreenPanel}
                />
              )
            }
          />
        )}
        <footer
          className={`h-20 bg-[#0f0f0f] border-t border-[#2a2a2a] px-4 z-40 overflow-hidden`}
        >
          <div className="flex justify-between items-center h-full max-w-screen mx-auto">
            <div className="flex items-center gap-4 min-w-[180px] w-[30%]">
              {barSong && (
                <>
                  <button
                    onClick={() => {
                      if (barSong.albumId) {
                        handleAlbumClick(barSong.albumId);
                      }
                    }}
                    className="flex-shrink-0 rounded-md overflow-hidden hover-scale"
                  >
                    <CoverImage
                      entity={barSong}
                      size="thumb"
                      defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                      alt={barSong.title}
                      className="w-12 h-12 object-cover"
                      loading="eager"
                    />
                  </button>
                  <div className="flex flex-col min-w-0">
                    <button
                      onClick={() => {
                        if (barSong.albumId) {
                          handleAlbumClick(barSong.albumId);
                        }
                      }}
                      className="self-start max-w-full font-medium truncate text-left hover:text-primary cursor-pointer focus:outline-none focus:text-primary text-sm"
                    >
                      {barSong.title}
                    </button>
                    <div className="text-xs text-zinc-400 truncate flex items-center gap-1 min-w-0">
                      {showSparkles && (
                        <Sparkles
                          className="size-3.5 shrink-0 text-primary"
                          aria-hidden
                        />
                      )}
                      <span className="truncate">
                        {barSong.artist && barSong.artist.length > 0
                          ? barSong.artist.map((artist, index) => (
                              <span key={artist._id}>
                                <button
                                  onClick={() => handleArtistClick(artist._id)}
                                  className="hover:text-primary focus:outline-none focus:text-primary"
                                >
                                  {artist.name}
                                </button>
                                {index < barSong.artist.length - 1 && ", "}
                              </span>
                            ))
                          : "Unknown Artist"}
                      </span>
                    </div>
                  </div>
                  <SaveSongToLibraryControl
                    song={barSong}
                    disabled={!user || isOffline}
                  />
                </>
              )}
            </div>
            <div className="flex flex-col items-center gap-2 flex-1 max-w-full sm:max-w-[45%]">
              <div className="flex items-center gap-2 sm:gap-4">
                <BarButton
                  className={`hover:text-white hover:bg-transparent! h-8 w-8 ${
                    effectiveShuffleMode !== "off"
                      ? "text-primary"
                      : "text-zinc-400"
                  }`}
                  onClick={toggleShuffle}
                  disabled={isAutoplayShown}
                  label={shuffleTitle}
                >
                  <div className="relative flex flex-col items-center justify-center">
                    <Shuffle className="size-4.5" />
                    {effectiveShuffleMode === "smart" && (
                      <div className="absolute -bottom-1 right-2 w-1 h-1 rounded-full bg-primary " />
                    )}
                  </div>
                </BarButton>
                <BarButton
                  label={t("mobile.previous")}
                  className="hover:text-white hover:bg-transparent! text-zinc-400 h-8 w-8"
                  onClick={() => {
                    const { currentTime, seekToTime, playPrevious } =
                      usePlayerStore.getState();
                    if (currentTime > 3) {
                      seekToTime(0);
                    } else {
                      void playPrevious();
                    }
                  }}
                  disabled={isPrevDisabled}
                >
                  <SkipBack className="size-5 fill-current" />
                </BarButton>
                <BarButton
                  variant="default"
                  label={isPlaying ? t("mobile.pause") : t("mobile.play")}
                  className="bg-white hover:bg-white/90 text-black rounded-full h-10 w-10"
                  onClick={togglePlay}
                  disabled={!currentSong}
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="h-5 w-5 fill-current ml-0.5" />
                  )}
                </BarButton>
                <BarButton
                  label={t("mobile.next")}
                  tooltip={<NextSongPreview />}
                  className="hover:text-white hover:bg-transparent! text-zinc-400 h-8 w-8"
                  onClick={playNext}
                  disabled={isNextDisabled}
                >
                  <SkipForward className="size-5 fill-current" />
                </BarButton>
                <BarButton
                  className={`hover:text-white hover:bg-transparent! h-8 w-8 ${
                    effectiveRepeatMode !== "off"
                      ? "text-primary"
                      : "text-zinc-400"
                  }`}
                  onClick={toggleRepeatMode}
                  disabled={isAutoplayShown}
                  label={t("player.toggleRepeat")}
                >
                  {effectiveRepeatMode === "one" ? (
                    <Repeat1 className="size-5" />
                  ) : (
                    <Repeat className="size-5" />
                  )}
                </BarButton>
              </div>
              <DesktopSeekRow held={held} />
            </div>
            <div className="flex items-center gap-4 min-w-[180px] w-[30%] justify-end">
              {(!isIosDevice || isDesktopFullScreenOpen) && (
                <BarButton
                  disabled={
                    !isDesktopFullScreenOpen && currentSong?.lyrics === ""
                  }
                  className={`hover:text-white hover:bg-transparent! h-5 w-5 ${
                    (
                      isDesktopFullScreenOpen
                        ? !isFullScreenLyricsHidden
                        : isDesktopLyricsOpen
                    )
                      ? "text-primary"
                      : "text-zinc-400"
                  }`}
                  onClick={() => {
                    if (isDesktopFullScreenOpen) {
                      toggleFullScreenLyrics();
                    } else {
                      setIsDesktopLyricsOpen(!isDesktopLyricsOpen);
                    }
                  }}
                  label={t("player.lyrics")}
                >
                  <Mic2 className="size-4.5" />
                </BarButton>
              )}

              <BarButton
                className={`hover:text-white hover:bg-transparent! h-5 w-5 ${
                  instrumentalMode && !stemBlocked ? "text-primary" : "text-zinc-400"
                } ${!user || stemBlocked ? "opacity-50 cursor-not-allowed" : ""}`}
                disabled={
                  !currentSong || !user || isInstrumentalLoading || stemBlocked
                }
                label={
                  stemBlocked
                    ? t("offline.unavailable")
                    : !user
                    ? t("auth.loginRequired")
                    : isInstrumentalLoading
                      ? t("player.instrumentalGenerating")
                      : t("player.instrumental")
                }
                onClick={() => void toggleInstrumental()}
              >
                {isInstrumentalLoading ? (
                  <Loader2 className="size-4.5 animate-spin" />
                ) : (
                  <AudioLines className="size-4.5" />
                )}
              </BarButton>

              {reverbSupported && (
                <DropdownMenu>
                  <Tooltip content={t("player.reverb")}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="icon"
                        variant="ghost"
                        className={`hover:text-white hover:bg-transparent! h-5 w-5 text-zinc-400`}
                        aria-label={t("player.reverb")}
                        disabled={!currentSong || !reverbEnabled}
                        onClick={() => {
                          if (!reverbEnabled) setReverbEnabled(true);
                        }}
                      >
                        <Waves className="size-4.5" />
                      </Button>
                    </DropdownMenuTrigger>
                  </Tooltip>
                  <DropdownMenuContent
                    side="top"
                    align="end"
                    className="w-48 p-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <DropdownMenuItem className="focus:bg-transparent">
                      <div className="flex items-center w-full gap-2">
                        <span className="text-sm text-zinc-400 w-8 mr-4">
                          {t("player.reverb")}
                        </span>
                        <Slider
                          value={[reverbMix * 100]}
                          max={100}
                          step={1}
                          className="flex-1 hover:cursor-grab active:cursor-grabbing"
                          onValueChange={(value) =>
                            setReverbMix(value[0] / 100)
                          }
                        />
                      </div>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <div className="flex items-center gap-3">
                {user && (
                  <BarButton
                    className={`hover:text-white hover:bg-transparent! h-5 w-5 ${
                      shownPanel === "devices" || isRemote
                        ? "text-primary"
                        : "text-zinc-400"
                    }`}
                    onClick={() => togglePanel("devices")}
                    aria-pressed={shownPanel === "devices"}
                    label={t("connect.title")}
                  >
                    <MonitorSpeaker className="size-4.5" />
                  </BarButton>
                )}
                {!isIosDevice && (
                  <>
                    <BarButton
                      label={masterVolume === 0 ? t("player.unmute") : t("player.mute")}
                      className="hover:text-white hover:bg-transparent! text-zinc-400 h-4 w-4"
                      onClick={toggleMute}
                      disabled={isVolumeFixed}
                    >
                      {renderVolumeIcon()}
                    </BarButton>
                    <Slider
                      value={[masterVolume]}
                      disabled={isVolumeFixed}
                      max={100}
                      step={1}
                      className="w-28 hover:cursor-grab active:cursor-grabbing"
                      onValueChange={(value) => {
                        const newVolume = value[0];
                        setMasterVolume(newVolume);
                        if (newVolume > 0) setPreviousMasterVolume(newVolume);
                      }}
                    />
                  </>
                )}
                <BarButton
                  className={`relative hover:text-white hover:bg-transparent! h-5 w-5 ${
                    shownPanel === "queue" ? "text-primary" : "text-zinc-400"
                  }`}
                  onClick={() => togglePanel("queue")}
                  aria-pressed={shownPanel === "queue"}
                  label={t("player.queue.title")}
                >
                  <List className="size-4.5" />
                  <JamCount />
                </BarButton>
                <BarButton
                  className="hover:text-white hover:bg-transparent! text-zinc-400 h-5 w-5"
                  onClick={() =>
                    isDesktopFullScreenOpen
                      ? closeDesktopFullScreen()
                      : void openDesktopFullScreen()
                  }
                  label={
                    isDesktopFullScreenOpen
                      ? t("player.exitFullScreen")
                      : t("player.fullScreen")
                  }
                >
                  {isDesktopFullScreenOpen ? (
                    <Minimize className="size-4.5" />
                  ) : (
                    <Maximize className="size-4.5" />
                  )}
                </BarButton>
              </div>
            </div>
          </div>
        </footer>
        <RemoteDeviceBar />
        </>
      )}

      <QueueDrawer
        isOpen={isQueueDrawerOpen}
        onOpenChange={handleQueueDrawerOpenChange}
      />
    </>
  );
};

export default PlaybackControls;
