// src/layout/DesktopFullScreenPlayer.tsx

import { useEffect, useRef, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CoverDominantBackdrop } from "@/components/CoverDominantBackdrop";
import { CoverImage } from "@/components/CoverImage";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import { useBlend } from "@/hooks/useBlend";
import { useDominantColor } from "@/hooks/useDominantColor";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import LyricsPage from "@/pages/LyricsPage/LyricsPage";
import { useConnectStore } from "@/stores/useConnectStore";
import { useUIStore } from "@/stores/useUIStore";
import {
  COLOR_EDGE,
  colorGradient,
  type BlendCover,
  type BlendFrame,
} from "@moodify/shared/player/blend";
import type { Song } from "@moodify/shared/types";

function setOpacity(el: HTMLElement | null, opacity: number | undefined) {
  if (el) el.style.opacity = opacity === undefined ? "" : String(opacity);
}

function placeCover(el: HTMLElement | null, cover: BlendCover | undefined) {
  if (!el) return;
  el.style.transform = cover
    ? `translateX(${cover.x * 100}%) scale(${cover.scale})`
    : "";
  setOpacity(el, cover?.opacity);
}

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
 * An AutoMix blend turns it into the next track: its colour flows in and its
 * cover comes out from behind the current one, and on the drop they take over.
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
  const reducedMotion = useReducedMotion();
  const openedAtPath = useRef(pathname);
  const { resolveAccentColor } = useDominantColor();

  const colorRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const oldCoverRef = useRef<HTMLDivElement>(null);
  const { blend, held, drops } = useBlend((frame: BlendFrame | null) => {
    if (colorRef.current && frame) {
      const shift = ((1 - frame.colorReach) / (1 + COLOR_EDGE)) * 100;
      colorRef.current.style.transform = `translateX(${shift}%)`;
      setOpacity(colorRef.current, frame.colorOpacity);
    }
    placeCover(coverRef.current, frame?.to);
    placeCover(oldCoverRef.current, frame?.from);
  });
  /** What the texts are about: the outgoing song until the drop. */
  const shown = held?.from ?? song;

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
      {blend ? (
        <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden bg-zinc-950">
          <div
            className="absolute inset-0"
            style={{
              backgroundColor: resolveAccentColor(blend.from.coverAccentHex),
            }}
          />
          <div
            ref={colorRef}
            className="absolute inset-y-0 left-0 will-change-transform"
            style={{
              width: `${(1 + COLOR_EDGE) * 100}%`,
              background: colorGradient(
                resolveAccentColor(song.coverAccentHex),
              ),
            }}
          />
          <div className="absolute inset-0 bg-black/60" />
        </div>
      ) : (
        <CoverDominantBackdrop accentColor={accentColor} />
      )}
      <div className="relative z-10 flex h-full">
        <div className="relative h-full min-w-0 flex-1 overflow-hidden">
          <div
            className={`flex h-full min-w-0 flex-col items-center justify-center pl-10 xl:pl-16 ${reducedMotion ? "" : "transition-[width,padding] duration-500 ease-in-out"} ${isLyricsHidden ? "w-full pr-10 xl:pr-16" : "w-1/2 pr-5 xl:pr-8"}`}
          >
            <div className="w-full max-w-[min(40rem,calc(100vh-17rem))]">
              <div className="relative">
                <div ref={coverRef}>
                  <CoverImage
                    entity={song}
                    size="large"
                    sizes="640px"
                    defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                    alt={song.title}
                    className="aspect-square w-full rounded-lg object-cover shadow-2xl"
                    loading="eager"
                  />
                </div>
                {blend && (
                  <div
                    ref={oldCoverRef}
                    className="pointer-events-none absolute inset-0"
                  >
                    <CoverImage
                      entity={blend.from}
                      size="large"
                      sizes="640px"
                      defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                      alt=""
                      className="aspect-square w-full rounded-lg object-cover shadow-2xl"
                      loading="eager"
                      decoding="sync"
                    />
                  </div>
                )}
              </div>
              <button
                onClick={() => shown.albumId && onAlbumClick(shown.albumId)}
                className="mt-6 block max-w-full truncate text-left text-3xl font-bold text-white hover:underline focus:outline-none focus-visible:underline"
              >
                {shown.title}
              </button>
              <p className="mt-1 truncate text-lg text-zinc-300">
                {Array.isArray(shown.artist) &&
                  shown.artist.map((artist, index) => (
                    <span key={artist._id}>
                      <button
                        onClick={() => onArtistClick(artist._id)}
                        className="hover:underline focus:outline-none focus-visible:underline"
                      >
                        {artist.name}
                      </button>
                      {index < shown.artist.length - 1 && ", "}
                    </span>
                  ))}
              </p>
            </div>
          </div>
          {/* Kept mounted and at its own width, so the lines fade out without rewrapping. */}
          <div
            className={`absolute inset-y-0 right-0 w-1/2 pl-5 pr-10 xl:pl-8 xl:pr-16 ${reducedMotion ? "" : "transition-[opacity,translate,visibility] duration-500 ease-in-out"} ${isLyricsHidden ? "invisible translate-x-12 opacity-0" : ""}`}
          >
            <div
              // Its lines would seek the next track, which plays already.
              className={`h-full ${held ? "pointer-events-none" : ""}`}
            >
              {/* A new one on the drop, so it opens on its line instead of scrolling there. */}
              <LyricsPage key={drops} variant="fullscreen" held={held} />
            </div>
          </div>
        </div>
        {panel && <div className="w-80 shrink-0">{panel}</div>}
      </div>
    </section>
  );
}
