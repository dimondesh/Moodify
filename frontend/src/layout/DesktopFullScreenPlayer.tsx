// src/layout/DesktopFullScreenPlayer.tsx

import { useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CoverDominantBackdrop } from "@/components/CoverDominantBackdrop";
import { CoverImage } from "@/components/CoverImage";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import LyricsPage from "@/pages/LyricsPage/LyricsPage";
import { useConnectStore } from "@/stores/useConnectStore";
import { useUIStore } from "@/stores/useUIStore";
import type { Song } from "@moodify/shared/types";

interface DesktopFullScreenPlayerProps {
  song: Song;
  accentColor: string;
  onClose: () => void;
  onAlbumClick: (albumId: string) => void;
  onArtistClick: (artistId: string) => void;
  /** The right panel, when it is open here. */
  panel: ReactNode;
}

/**
 * Desktop layout of the full screen player: cover on the left, lyrics on the
 * right, or the cover alone in the middle when lyrics are hidden. Covers everything above the playback bar, which keeps the controls.
 */
export function DesktopFullScreenPlayer({
  song,
  accentColor,
  onClose,
  onAlbumClick,
  onArtistClick,
  panel,
}: DesktopFullScreenPlayerProps) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const isRemote = useConnectStore((s) => s.remote);
  const isLyricsHidden = useUIStore((s) => s.isFullScreenLyricsHidden);
  const openedAtPath = useRef(pathname);

  useEffect(() => {
    if (openedAtPath.current !== pathname) onClose();
  }, [pathname, onClose]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Radix marks Escape as handled when it closes a menu or dialog on top.
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    // In browser full screen Escape never reaches the page, only this event does.
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) onClose();
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, [onClose]);

  return (
    <section
      aria-label={t("player.nowPlaying")}
      // Above the playback bar, and the "listening on" line under it.
      className={`fixed inset-x-0 top-0 ${isRemote ? "bottom-26" : "bottom-20"} isolate z-40 overflow-hidden animate-in fade-in slide-in-from-bottom-8 duration-300 ease-out`}
    >
      <CoverDominantBackdrop accentColor={accentColor} />
      <div className="relative z-10 flex h-full">
        <div
          className={`grid h-full min-w-0 flex-1 gap-10 px-10 xl:gap-16 xl:px-16 ${isLyricsHidden ? "grid-cols-1" : "grid-cols-2"}`}
        >
          <div className="flex min-w-0 flex-col items-center justify-center">
            <div className="w-full max-w-[min(40rem,calc(100vh-17rem))]">
              <CoverImage
                entity={song}
                size="large"
                sizes="640px"
                defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                alt={song.title}
                className="aspect-square w-full rounded-lg object-cover shadow-2xl"
                loading="eager"
              />
              <button
                onClick={() => song.albumId && onAlbumClick(song.albumId)}
                className="mt-6 block max-w-full truncate text-left text-3xl font-bold text-white hover:underline focus:outline-none focus-visible:underline"
              >
                {song.title}
              </button>
              <p className="mt-1 truncate text-lg text-zinc-300">
                {Array.isArray(song.artist) &&
                  song.artist.map((artist, index) => (
                    <span key={artist._id}>
                      <button
                        onClick={() => onArtistClick(artist._id)}
                        className="hover:underline focus:outline-none focus-visible:underline"
                      >
                        {artist.name}
                      </button>
                      {index < song.artist.length - 1 && ", "}
                    </span>
                  ))}
              </p>
            </div>
          </div>
          {!isLyricsHidden && (
            <div className="min-h-0 min-w-0">
              <LyricsPage variant="fullscreen" />
            </div>
          )}
        </div>
        {panel && <div className="w-80 shrink-0">{panel}</div>}
      </div>
    </section>
  );
}
