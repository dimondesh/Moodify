// src/pages/SearchPage/PlaylistGrid.tsx
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import SectionHeader from "@/components/SectionHeader";
import type { Playlist } from "@moodify/shared/types";
import SectionGridSkeleton from "../../components/ui/skeletons/PlaylistSkeleton";
import { useTranslation } from "react-i18next";
import { CoverImage } from "@/components/CoverImage";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import { playlistOwnerLabel } from "@/lib/site-meta";
import { getPlaylistDisplayTitle } from "@/lib/entitySection";
import UniversalPlayButton from "@/layout/UniversalPlayButton";

import { useAddRecentSearch } from "@/hooks/queries/useSearch";

type PlaylistGridProps = {
  /** Show every item (the category's own tab). */
  expanded?: boolean;
  title: string;
  playlists: Playlist[];
  isLoading: boolean;
};

const PlaylistGridComponent = ({
  title,
  playlists,
  isLoading,
  expanded,
}: PlaylistGridProps) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [showAll, setShowAll] = useState(false);
  const { mutate: addRecentSearch } = useAddRecentSearch();

  const handlePlaylistClick = (playlist: Playlist) => {
    addRecentSearch({ itemId: playlist._id, itemType: "Playlist" });
    navigate(`/playlists/${playlist._id}`);
  };

  if (isLoading) return <SectionGridSkeleton />;

  const playlistsToShow = showAll || expanded ? playlists : playlists.slice(0, 5);

  return (
    <div className="mb-6 w-full">
      <SectionHeader
        title={title}
        onShowAll={
          !expanded && playlists.length > 5 ? () => setShowAll(!showAll) : undefined
        }
        actionLabel={showAll ? t("searchpage.showLess") : undefined}
      />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {playlistsToShow.map((playlist) => {
          const displayTitle = getPlaylistDisplayTitle(
            playlist,
            i18n.language,
            t,
          );
          return (
            <div
              key={playlist._id}
              className="bg-transparent p-0 rounded-md transition-all group cursor-pointer"
              onClick={() => handlePlaylistClick(playlist)}
            >
              <div className="relative mb-2">
                <div className="relative aspect-square shadow-lg overflow-hidden rounded-md">
                  <CoverImage
                    entity={playlist}
                    size="card"
                    defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                    alt={displayTitle}
                    className="absolute inset-0 h-full w-full object-cover rounded-md transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
                <UniversalPlayButton
                  entity={playlist}
                  entityType="playlist"
                  className="absolute bottom-3 right-2"
                  size="sm"
                />
              </div>
              <div className="px-1">
                <h3 className="font-semibold text-sm truncate">
                  {displayTitle}
                </h3>
                <p className="text-xs text-zinc-400 leading-tight truncate">
                  {playlistOwnerLabel(playlist.owner, t("common.unknownArtist"))}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const PlaylistGrid = React.memo(PlaylistGridComponent);
export default PlaylistGrid;
