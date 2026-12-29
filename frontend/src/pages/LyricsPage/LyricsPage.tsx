// frontend/src/pages/LyricsPage/LyricsPage.tsx

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import type { ReactNode } from "react";
import { usePlayerStore } from "../../stores/usePlayerStore";
import { getArtistNames } from "@/lib/utils";
import { parseLrc, type LyricLine } from "@moodify/shared/lib/lyrics";
import type { Blend } from "@moodify/shared/player/blend";
import { ScrollArea } from "../../components/ui/scroll-area";
import { Button } from "../../components/ui/button";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Drawer } from "vaul";
import { useLyricsAutoScroll } from "@/hooks/useLyricsAutoScroll";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { MOBILE_MEDIA_QUERY } from "@/constants/breakpoints";
import { useDominantColor } from "@/hooks/useDominantColor";
import { CoverDominantBackdrop } from "@/components/CoverDominantBackdrop";

function getScrollAreaViewport(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  return (
    (root.querySelector(
      '[data-slot="scroll-area-viewport"]',
    ) as HTMLElement | null) ??
    (root.querySelector(
      "[data-radix-scroll-area-viewport]",
    ) as HTMLElement | null)
  );
}

/** Same paint stack as `CoverDominantBackdrop` so header matches lyrics area. */
function MobileDominantDrawerHeader({
  backdropColor,
  children,
}: {
  backdropColor: string;
  children: ReactNode;
}) {
  return (
    <div className="relative z-10 shrink-0 overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-zinc-950"
        aria-hidden
      >
        <div
          className="pointer-events-none absolute inset-0 transition-[background-color] duration-300 ease-out"
          style={{ backgroundColor: backdropColor }}
        />
        <div className="pointer-events-none absolute inset-0 bg-black/60" />
      </div>
      <div className="relative">{children}</div>
    </div>
  );
}

interface LyricsPageProps {
  /** `fullscreen` is the right half of the desktop full screen player, which paints the backdrop. */
  variant?: "desktop" | "mobile-drawer" | "fullscreen";
  /** An AutoMix blend before its drop: still the outgoing track's lyrics. */
  held?: Blend | null;
}

const LyricsPage: React.FC<LyricsPageProps> = ({
  variant = "desktop",
  held = null,
}) => {
  const { t } = useTranslation();
  const {
    currentSong,
    currentTime,
    setIsDesktopLyricsOpen,
    setIsMobileLyricsFullScreen,
    setIsFullScreenPlayerOpen,
    seekToTime,
  } = usePlayerStore();

  const lyricsScrollAreaRef = useRef<HTMLDivElement>(null);
  const mobileLyricsScrollRef = useRef<HTMLDivElement>(null);
  const isMobile = useMediaQuery(MOBILE_MEDIA_QUERY);

  const getLyricsScrollEl = useCallback((): HTMLElement | null => {
    if (variant === "mobile-drawer") return mobileLyricsScrollRef.current;
    return getScrollAreaViewport(lyricsScrollAreaRef.current);
  }, [variant]);

  // Создаем локальное состояние для хранения отображаемой песни и текста
  const [displayState, setDisplayState] = useState<{
    song: typeof currentSong;
    lyrics: LyricLine[];
  }>({
    song: currentSong,
    lyrics: currentSong?.lyrics ? parseLrc(currentSong.lyrics) : [],
  });

  // Синхронизируем глобальное состояние с локальным, защищаясь от undefined (загрузки)
  useEffect(() => {
    setDisplayState((prev) => {
      if (!currentSong) {
        return { song: null, lyrics: [] };
      }

      // Если lyrics !== undefined, значит загрузка завершена (либо текст есть, либо пустая строка)
      if (currentSong.lyrics !== undefined) {
        return { song: currentSong, lyrics: parseLrc(currentSong.lyrics) };
      }

      // Если это самая первая песня и предыдущей нет — показываем её без текста
      if (!prev.song) {
        return { song: currentSong, lyrics: [] };
      }

      // Если идет загрузка (undefined) и есть предыдущая песня — оставляем предыдущую (предотвращаем мерцание)
      return prev;
    });
  }, [currentSong]);

  const heldState = useMemo(
    () => held && { song: held.from, lyrics: parseLrc(held.from.lyrics ?? "") },
    [held],
  );
  const { song: displaySong, lyrics } = heldState ?? displayState;
  const realCurrentTime = held ? held.fromPosition() : currentTime;

  const coverAccentHex =
    currentSong?.coverAccentHex ?? displaySong?.coverAccentHex;

  const { resolveAccentColor } = useDominantColor();
  const [backdropColor, setBackdropColor] = useState("#27272a");

  useEffect(() => {
    setBackdropColor(resolveAccentColor(coverAccentHex));
  }, [coverAccentHex, resolveAccentColor, displaySong?._id, currentSong?._id]);

  const activeLineIndex = lyrics.findIndex(
    (line, index) =>
      realCurrentTime >= line.time &&
      (index === lyrics.length - 1 || realCurrentTime < lyrics[index + 1].time),
  );

  const { resume: resumeAutoScroll } = useLyricsAutoScroll({
    getScrollEl: getLyricsScrollEl,
    lyrics,
    activeLineIndex,
    songId: displaySong?._id,
  });

  const handleClose = () => {
    if (variant === "mobile-drawer") {
      setIsMobileLyricsFullScreen(false);
      setIsFullScreenPlayerOpen(true);
    } else {
      setIsDesktopLyricsOpen(false);
    }
  };

  const handleLyricLineClick = (time: number) => {
    resumeAutoScroll();
    seekToTime(time);
  };

  const isLoading = displaySong?.lyrics === undefined;

  // Показываем заглушку только если загрузка завершена, а текста так и нет
  if (!displaySong || (!isLoading && !lyrics.length)) {
    if (variant === "mobile-drawer") {
      return (
        <div className="isolate relative flex min-h-0 flex-1 flex-col overflow-hidden overscroll-none bg-zinc-950">
          <CoverDominantBackdrop accentColor={backdropColor} />
          {displaySong ? (
            <MobileDominantDrawerHeader backdropColor={backdropColor}>
              <div className="flex w-full items-start gap-1 px-2 pb-3 pt-2">
                <Drawer.Close asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    data-vaul-no-drag
                    className="-mt-0.5 shrink-0 text-zinc-300 hover:text-white"
                    aria-label={t("player.close")}
                  >
                    <ChevronDown className="h-6 w-6" />
                  </Button>
                </Drawer.Close>
                <div className="flex min-w-0 flex-1 flex-col items-center px-1 text-center">
                  <Drawer.Title className="m-0 text-balance text-xl font-bold leading-snug text-white">
                    {displaySong.title}
                  </Drawer.Title>
                  <Drawer.Description className="mt-1.5 block text-balance text-sm font-normal leading-snug text-zinc-300">
                    {getArtistNames(displaySong.artist, [])}
                  </Drawer.Description>
                </div>
                <div className="w-10 shrink-0" aria-hidden />
              </div>
            </MobileDominantDrawerHeader>
          ) : (
            <MobileDominantDrawerHeader backdropColor={backdropColor}>
              <div className="flex w-full items-center px-2 pb-2 pt-1">
                <Drawer.Close asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    data-vaul-no-drag
                    className="shrink-0 text-zinc-300 hover:text-white"
                    aria-label={t("player.close")}
                  >
                    <ChevronDown className="h-6 w-6" />
                  </Button>
                </Drawer.Close>
                <Drawer.Title className="sr-only">
                  {t("player.lyrics")}
                </Drawer.Title>
                <div className="w-10 shrink-0" aria-hidden />
              </div>
            </MobileDominantDrawerHeader>
          )}
          <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-8 pb-10 pt-6 text-center">
            <p className="max-w-md text-balance text-2xl font-bold leading-snug tracking-tight text-white drop-shadow-md sm:text-3xl">
              {t("player.noLyrics")}
            </p>
            <Drawer.Close asChild>
              <Button
                variant="ghost"
                className="mt-8 text-zinc-300"
                data-vaul-no-drag
              >
                {t("player.close")}
              </Button>
            </Drawer.Close>
          </div>
        </div>
      );
    }

    if (variant === "fullscreen") {
      return (
        <div className="flex h-full items-center">
          <p className="text-balance text-3xl font-bold leading-snug tracking-tight text-white/60">
            {t("player.noLyrics")}
          </p>
        </div>
      );
    }

    return (
      <div className="isolate relative flex h-full min-h-0 w-full flex-col overflow-hidden overscroll-none bg-zinc-950">
        <CoverDominantBackdrop accentColor={backdropColor} />
        <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center px-8 py-12 text-center">
          <p className="max-w-lg text-balance text-2xl font-bold leading-snug tracking-tight text-white drop-shadow-md sm:text-3xl md:text-4xl">
            {t("player.noLyrics")}
          </p>
          <Button
            variant="ghost"
            className="mt-8 text-zinc-300 hover:text-white"
            onClick={handleClose}
          >
            {t("player.close")}
          </Button>
        </div>
      </div>
    );
  }

  const showLyricsEdgeMask =
    variant === "fullscreen" || (variant === "desktop" && isMobile);
  const lyricLineClass =
    variant === "desktop"
      ? "py-1.5 text-4xl sm:text-5xl md:text-6xl px-2 font-semibold transition-colors duration-500 ease-out"
      : variant === "fullscreen"
        ? "py-2 text-3xl xl:text-4xl 2xl:text-5xl px-2 font-semibold transition-colors duration-500 ease-out"
        : "py-1 text-3xl px-2 font-semibold transition-colors duration-500 ease-out";

  const lyricsBlocks = (
    <>
      <div className="pointer-events-none h-[8vh] w-full"></div>
      {lyrics.map((line, index) => (
        <p
          key={index}
          className={`${lyricLineClass} lyric-line-${index} cursor-pointer drop-shadow-md hover:text-white ${
            index === activeLineIndex
              ? "text-white"
              : "text-white/20 hover:text-zinc-200"
          }`}
          onClick={() => handleLyricLineClick(line.time)}
        >
          {line.text}
        </p>
      ))}
      <div className="pointer-events-none h-[50vh] w-full"></div>
    </>
  );

  if (variant === "mobile-drawer") {
    return (
      <div className="isolate relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden overscroll-none bg-zinc-950">
        <CoverDominantBackdrop accentColor={backdropColor} />
        <MobileDominantDrawerHeader backdropColor={backdropColor}>
          <div className="flex w-full items-start gap-1 px-2 pb-3 pt-2">
            <Drawer.Close asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-vaul-no-drag
                className="shrink-0 text-zinc-300 hover:text-white"
                aria-label={t("player.close")}
              >
                <ChevronDown className="h-6 w-6" />
              </Button>
            </Drawer.Close>
            <div className="flex min-w-0 flex-1 flex-col items-center px-1 text-center">
              <Drawer.Title className="m-0 text-balance text-md font-bold leading-snug text-white">
                {displaySong.title}
              </Drawer.Title>
              <Drawer.Description className="mt-0 block text-balance text-xs font-normal leading-snug text-zinc-300">
                {getArtistNames(displaySong.artist, [])}
              </Drawer.Description>
            </div>
            <div className="w-10 shrink-0" aria-hidden />
          </div>
        </MobileDominantDrawerHeader>

        <div className="relative z-10 flex min-h-0 flex-1 flex-col px-4 pb-3 pt-1 text-white">
          <div
            ref={mobileLyricsScrollRef}
            className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-y-contain no-scrollbar [-webkit-overflow-scrolling:touch]"
          >
            {lyricsBlocks}
          </div>
        </div>
      </div>
    );
  }

  const lyricsScrollArea = (
    <ScrollArea
      className="relative z-10 h-full min-h-0 w-full max-w-4xl flex-1 overflow-hidden text-left"
      ref={lyricsScrollAreaRef}
      style={{
        maskImage: showLyricsEdgeMask
          ? "linear-gradient(to bottom, transparent 0%, black 15%, black 85%, transparent 100%)"
          : "none",
        WebkitMaskImage: showLyricsEdgeMask
          ? "linear-gradient(to bottom, transparent 0%, black 15%, black 85%, transparent 100%)"
          : "none",
      }}
    >
      {lyricsBlocks}
    </ScrollArea>
  );

  if (variant === "fullscreen") {
    return <div className="flex h-full text-white">{lyricsScrollArea}</div>;
  }

  return (
    <div className="isolate relative flex h-full min-h-0 w-full flex-col overflow-hidden overscroll-none bg-zinc-950">
      <CoverDominantBackdrop accentColor={backdropColor} />

      <div className="relative z-10 flex h-full min-h-0 w-full flex-1 flex-col items-center justify-start p-4 pt-6 text-white sm:p-8">
        {lyricsScrollArea}
      </div>
    </div>
  );
};

export default LyricsPage;
