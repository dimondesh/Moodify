import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Pause, Play } from "lucide-react";
import { CoverImage } from "@/components/CoverImage";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import {
  getHubDisplayName,
  getPlaylistDisplayTitle,
} from "@/lib/entitySection";
import { moodColor, type MoodMix } from "@/lib/moods";
import { cn } from "@/lib/utils";
import { usePlayerStore } from "@/stores/usePlayerStore";
import type { Song } from "@moodify/shared/types";

const COLUMNS = 3;
const COVERS_PER_COLUMN = 5;
/** How long a mood stays before the next one comes by itself. */
const MOOD_MS = 6000;

/** One cover per album; a short mix repeats them, so that every card has one. */
const wallCovers = (mix: MoodMix): Song[] => {
  const byAlbum = new Map<string, Song>();
  for (const song of mix.songs as Song[]) {
    const key = String(song.albumId ?? song._id);
    if (!byAlbum.has(key)) byAlbum.set(key, song);
  }
  const covers = [...byAlbum.values()];
  if (covers.length === 0) return [];
  return Array.from(
    { length: COLUMNS * COVERS_PER_COLUMN },
    (_, i) => covers[i % covers.length],
  );
};

/**
 * Slowly drifting columns of cards. The cards stay and keep moving when the mood changes,
 * only the covers on them do, one card after another. `mixes` are the moods to have ready,
 * `active` the one to show.
 */
const CoverWall = ({ mixes, active }: { mixes: MoodMix[]; active: MoodMix }) => {
  const reducedMotion = useReducedMotion();
  const layers = mixes.map((mix) => ({ mix, covers: wallCovers(mix) }));

  return (
    <div className="absolute inset-0 flex items-start justify-center gap-3 rotate-[-10deg] scale-125">
      {Array.from({ length: COLUMNS }, (_, column) => (
        <div
          key={column}
          className="w-1/3 max-w-44 shrink-0"
          style={
            reducedMotion
              ? undefined
              : {
                  animation: `mood-drift ${50 + column * 12}s linear infinite ${column % 2 ? "reverse" : "normal"}`,
                }
          }
        >
          {/* Twice, so that the loop has no seam. */}
          {Array.from({ length: COVERS_PER_COLUMN * 2 }, (_, i) => {
            const row = i % COVERS_PER_COLUMN;
            const slot = row * COLUMNS + column;
            const delay = reducedMotion ? "0ms" : `${(row + column) * 70}ms`;
            return (
              <div
                key={i}
                className="relative mb-3 aspect-square overflow-hidden rounded-md"
              >
                {layers.map(
                  ({ mix, covers }) =>
                    covers[slot] && (
                      <CoverImage
                        key={mix._id}
                        entity={covers[slot]}
                        size="card"
                        sizes="176px"
                        defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                        alt=""
                        loading="eager"
                        className={cn(
                          "absolute inset-0 size-full object-cover transition-opacity duration-500 animate-[mood-cover-in_500ms_ease-out_backwards]",
                          mix === active ? "opacity-100" : "opacity-0",
                        )}
                        style={{ transitionDelay: delay, animationDelay: delay }}
                      />
                    ),
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};

interface MoodHeroProps {
  mixes: MoodMix[];
  initial: MoodMix;
}

/** Top of the guest home: the moods are the headline, each repaints the block. They change by
 * themselves until the guest chooses one. */
const MoodHero = ({ mixes, initial }: MoodHeroProps) => {
  const { t, i18n } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [mood, setMood] = useState(initial);
  const [previous, setPrevious] = useState(initial);
  const [chosen, setChosen] = useState(false);
  const [held, setHeld] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const sectionRef = useRef<HTMLElement>(null);
  const next = mixes[(mixes.indexOf(mood) + 1) % mixes.length];

  const isPlayingMood = usePlayerStore(
    (s) =>
      s.isPlaying &&
      s.currentPlaybackContext?.type === "playlist" &&
      s.currentPlaybackContext.entityId === mood._id,
  );

  const show = (mix: MoodMix) => {
    if (mix === mood) return;
    setPrevious(mood);
    setMood(mix);
  };

  const choose = (mix: MoodMix) => {
    setChosen(true);
    show(mix);
  };

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const observer = new IntersectionObserver(([entry]) =>
      setOnScreen(entry.isIntersecting),
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  const rotating =
    mixes.length > 1 && !chosen && !held && onScreen && !reducedMotion;
  useEffect(() => {
    if (!rotating) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setPrevious(mood);
      setMood(next);
    }, MOOD_MS);
    return () => clearInterval(timer);
  }, [rotating, mood, next]);

  // The next covers are there before their turn, so that they are loaded.
  const ready = [...new Set([previous, mood, ...(rotating ? [next] : [])])];

  const handlePlay = () => {
    setChosen(true);
    const { playAlbum, togglePlay } = usePlayerStore.getState();
    if (isPlayingMood) {
      togglePlay();
      return;
    }
    playAlbum(mood.songs as Song[], 0, {
      type: "playlist",
      entityId: mood._id,
      entityTitle: getPlaylistDisplayTitle(mood, i18n.language, t),
      supportsSmartShuffle: false,
    });
  };

  return (
    <section
      ref={sectionRef}
      onPointerEnter={(e) => e.pointerType === "mouse" && setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={(e) => e.target.matches(":focus-visible") && setHeld(true)}
      onBlur={() => setHeld(false)}
      aria-label={t("homepage.moodHero.question")}
      className="@container relative overflow-hidden transition-colors duration-700"
      style={{ backgroundColor: moodColor(mood) }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none relative h-44 overflow-hidden [mask-image:linear-gradient(to_bottom,black_40%,transparent)] @2xl:absolute @2xl:inset-y-0 @2xl:right-0 @2xl:h-auto @2xl:w-1/2 @2xl:[mask-image:linear-gradient(to_right,transparent,black_45%)]"
      >
        <CoverWall mixes={ready} active={mood} />
      </div>

      {/* Before the text: the fade must not cover the button. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0f0f0f] to-transparent"
      />

      <div className="relative flex flex-col justify-between gap-6 px-4 pb-10 pt-3 sm:px-6 @2xl:min-h-[26rem] @2xl:w-[55%] @2xl:pb-14 @2xl:pt-8">
        <div>
          <h1 className="mb-3 text-base font-medium text-white @2xl:mb-5 @2xl:text-lg">
            {t("homepage.moodHero.question")}
          </h1>
          <div className="flex flex-wrap gap-x-4 gap-y-1 @2xl:gap-x-5">
            {mixes.map((mix) => {
              const active = mix === mood;
              return (
                <button
                  key={mix._id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => choose(mix)}
                  className={cn(
                    "cursor-pointer rounded-sm text-left text-2xl font-bold leading-tight tracking-tight transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white @2xl:text-4xl",
                    active ? "text-white" : "text-white/50 hover:text-white/80",
                  )}
                >
                  {getHubDisplayName(
                    {
                      name: mix.sourceName ?? mix.title,
                      localizedNames: mix.localizedNames,
                    },
                    i18n.language,
                    t,
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={handlePlay}
            className="flex h-12 cursor-pointer items-center gap-2 rounded-full bg-white px-6 font-semibold text-black transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {isPlayingMood ? (
              <Pause className="size-5 fill-current" />
            ) : (
              <Play className="size-5 fill-current" />
            )}
            {t(
              isPlayingMood
                ? "homepage.moodHero.pause"
                : "homepage.moodHero.play",
            )}
          </button>
          <Link
            to={`/playlists/${mood._id}`}
            className="font-medium text-white underline-offset-4 hover:underline"
          >
            {t("homepage.moodHero.open")}
          </Link>
        </div>
      </div>
    </section>
  );
};

export default React.memo(MoodHero);
