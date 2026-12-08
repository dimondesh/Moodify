import React from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Play } from "lucide-react";
import { usePlayerStore } from "@/stores/usePlayerStore";
import Equalizer from "@/components/ui/equalizer";
import { CoverImage } from "@/components/CoverImage";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import type { Song } from "@moodify/shared/types";
import { listensKey } from "@moodify/shared/lib/listens";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/stores/useAuthStore";
import { SaveSongToLibraryControl } from "@/layout/SaveSongToLibraryControl";

interface TopTrack extends Song {
  listenCount: number;
  lastListened: string;
}

interface TopTracksThisMonthProps {
  userId: string;
  isMyProfile: boolean;
  tracks: TopTrack[];
  errorMessage: string | null;
}

const TopTracksThisMonth: React.FC<TopTracksThisMonthProps> = ({
  userId,
  isMyProfile,
  tracks,
  errorMessage,
}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { currentSong, isPlaying, playAlbum, togglePlay } = usePlayerStore();
  const user = useAuthStore((s) => s.user);

  const handlePlaySpecificSong = (song: TopTrack, index: number) => {
    if (currentSong?._id === song._id && isPlaying) {
      togglePlay();
    } else {
      playAlbum(tracks, index);
    }
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const handleShowAllTracks = () => {
    navigate(`/users/${userId}/top-tracks`);
  };

  if (!isMyProfile) {
    return null;
  }

  if (errorMessage || tracks.length === 0) {
    return null;
  }

  const [topTrack, ...restTracks] = tracks;
  const artistName = (track: TopTrack) =>
    (Array.isArray(track.artist) && track.artist[0]?.name) ||
    t("common.unknownArtist");

  return (
    <div className="mt-12">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl sm:text-2xl font-bold">
          {t("pages.profile.topTracksThisMonth")}
        </h2>
        <Button
          variant="link"
          className="text-sm text-zinc-400 hover:text-white p-0 h-auto"
          onClick={handleShowAllTracks}
        >
          {t("pages.profile.showAll")}
        </Button>
      </div>
      <div className="grid gap-2 xl:grid-cols-2 xl:gap-4">
      <button
        type="button"
        onClick={() => handlePlaySpecificSong(topTrack, 0)}
        className="group flex w-full min-w-0 items-center gap-4 rounded-xl p-3 sm:p-4 text-left transition-[filter] hover:brightness-125"
        style={{
          background: `linear-gradient(135deg, ${topTrack.coverAccentHex || "#8b5cf6"}b3 0%, #1a1a1a 85%)`,
        }}
      >
        <CoverImage
          entity={topTrack}
          size="card"
          defaultUrl={CDN_DEFAULT_ALBUM_COVER}
          alt={topTrack.title}
          className="size-24 sm:size-32 xl:size-44 shrink-0 rounded-lg object-cover shadow-lg"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-white/70">#1</span>
          <span className="block truncate text-xl sm:text-2xl font-bold text-white">
            {topTrack.title}
          </span>
          <span className="block truncate text-sm text-zinc-300">
            {artistName(topTrack)}
          </span>
          <span className="block text-sm text-zinc-300">
            {topTrack.listenCount}{" "}
            {t(listensKey(topTrack.listenCount, i18n.language))}
          </span>
        </span>
        {currentSong?._id === topTrack._id && isPlaying ? (
          <Equalizer />
        ) : (
          <Play className="mr-2 size-6 shrink-0 fill-current text-white opacity-0 group-hover:opacity-100" />
        )}
      </button>
      <div className="flex min-w-0 flex-col justify-center gap-2">
        {restTracks.map((track, restIndex) => {
          const index = restIndex + 1;
          const isCurrentSong = currentSong?._id === track._id;

          return (
            <div
              key={`${track._id}-${index}`}
              className="flex items-center gap-4 p-2 rounded-md hover:bg-zinc-800/50 cursor-pointer group"
              onClick={() => handlePlaySpecificSong(track, index)}
            >
              <div className="flex items-center justify-center w-4 text-zinc-400">
                {isCurrentSong && isPlaying ? (
                  <Equalizer />
                ) : (
                  <span className="group-hover:hidden">{index + 1}</span>
                )}
                {!isCurrentSong && (
                  <Play className="h-4 w-4 hidden group-hover:block fill-current text-zinc-400  " />
                )}
              </div>
              <div className="w-12 h-12 flex-shrink-0">
                <CoverImage
                  entity={track}
                  size="thumb"
                  defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                  alt={track.title}
                  className="w-full h-full object-cover rounded-md"
                />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-white truncate max-w-40 sm:max-w-900">
                  {track.title}
                </h3>
                <p className="text-sm text-zinc-400 truncate">
                  {artistName(track)}
                </p>
              </div>
              <div className="flex items-center gap-2 text-sm text-zinc-400">
                <span>{formatTime(track.duration ?? 0)}</span>
                <SaveSongToLibraryControl
                  song={track}
                  disabled={!user}
                  className="shrink-0"
                  iconClassName="h-4 w-4"
                />
              </div>
            </div>
          );
        })}
      </div>
      </div>
    </div>
  );
};

export default TopTracksThisMonth;
