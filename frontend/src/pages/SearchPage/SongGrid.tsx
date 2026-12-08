// src/pages/SearchPage/SongGrid.tsx
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button";
import type { Song } from "@moodify/shared/types";
import UniversalPlayButton from "@/layout/UniversalPlayButton";
import SectionGridSkeleton from "../../components/ui/skeletons/PlaylistSkeleton";
import { useArtists } from "@/hooks/queries";
import { getArtistNames } from "../../lib/utils";
import { useTranslation } from "react-i18next";
import { CoverImage } from "@/components/CoverImage";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";

import { useAddRecentSearch } from "@/hooks/queries/useSearch";

type SectionGridProps = {
  /** Show every item (the category's own tab). */
  expanded?: boolean;
  title: string;
  songs: Song[];
  isLoading: boolean;
};

const SongGridComponent = ({
  title,
  songs,
  isLoading,
  expanded,
}: SectionGridProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [showAll, setShowAll] = useState(false);
  const { data: artists = [] } = useArtists();
  const { mutate: addRecentSearch } = useAddRecentSearch();

  const handleSongClick = (song: Song) => {
    addRecentSearch({ itemId: song._id, itemType: "Song" });
    if (typeof song.albumId === "string" && song.albumId.length > 0) {
      navigate(`/albums/${song.albumId}`);
    } else {
      console.warn("albumId is missing or not a string:", song.albumId);
    }
  };

  if (isLoading) return <SectionGridSkeleton />;

  const songsToShow = showAll || expanded ? songs : songs.slice(0, 5);

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg sm:text-xl font-bold text-white">{title}</h2>
        {!expanded && songs.length > 5 && (
          <Button
            variant="link"
            className="text-sm text-gray-400 hover:text-[#8b5cf6]"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? t("searchpage.showLess") : t("searchpage.showAll")}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {songsToShow.map((song) => {
          return (
            <div
              key={song._id}
              className="bg-transparent p-0 rounded-md transition-all group cursor-pointer"
              onClick={() => handleSongClick(song)}
            >
              <div className="relative mb-2">
                <div className="relative aspect-square shadow-lg overflow-hidden rounded-md">
                  <CoverImage
                    entity={song}
                    alt={song.title || t("common.noTitle")}
                    className="absolute inset-0 h-full w-full object-cover rounded-md transition-transform duration-300 group-hover:scale-105"
                    size="card"
                    defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                  />
                </div>
                <UniversalPlayButton
                  entity={song}
                  entityType="song"
                  songs={songs}
                  className="absolute bottom-3 right-2"
                  size="sm"
                />
              </div>
              <div className="px-1">
                <h3 className="font-semibold text-sm truncate">{song.title}</h3>
                <p className="text-xs text-zinc-400 leading-tight truncate">
                  {getArtistNames(
                    song.artist.map((artist) => artist._id),
                    artists
                  )}
                </p>
                {song.lyricsMatch && (
                  <p className="mt-0.5 text-xs italic text-zinc-500 leading-tight line-clamp-2">
                    «{song.lyricsMatch}»
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const SongGrid = React.memo(SongGridComponent);
export default SongGrid;
