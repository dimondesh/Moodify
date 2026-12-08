// frontend/src/components/RecentlyListenedArtists.tsx

import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";
import CardStrip from "./CardStrip";
import type { Artist } from "@moodify/shared/types";
import FixedRowEntitySection from "@/components/home/FixedRowEntitySection";

interface RecentlyListenedArtistsProps {
  isMyProfile: boolean;
  showRecentlyListenedArtists?: boolean;
  artists: Artist[];
  fetchStatus: "ok" | "private" | "error";
}

const RecentlyListenedArtists: React.FC<RecentlyListenedArtistsProps> = ({
  isMyProfile,
  showRecentlyListenedArtists = true,
  artists,
  fetchStatus,
}) => {
  const { t } = useTranslation();

  const displayItems = useMemo(
    () =>
      artists.map(
        (a) =>
          ({ ...a, itemType: "artist" as const }) as Artist & {
            itemType: "artist";
          },
      ),
    [artists],
  );

  const listPageItems = useMemo(
    () =>
      artists.map((a) => ({
        _id: a._id,
        name: a.name,
        images: a.images,
        type: "artist" as const,
        itemType: "artist" as const,
      })),
    [artists],
  );

  if (fetchStatus === "private" && !isMyProfile) {
    return null;
  }

  if (fetchStatus === "private" && isMyProfile) {
    return null;
  }

  if (fetchStatus === "error") {
    return null;
  }

  if (artists.length === 0) {
    return null;
  }

  const noticeSlot =
    isMyProfile && showRecentlyListenedArtists === false ? (
      <p className="text-xs text-gray-400 mb-4">
        {t("pages.profile.visibleOnlyToYou")}
      </p>
    ) : undefined;

  return (
    <div>
      <div className="sm:hidden mt-12">
        <h2 className="text-xl sm:text-2xl font-bold mb-4 text-white">
          {t("pages.profile.recentlyListenedArtists")}
        </h2>
        {noticeSlot}
        <CardStrip items={displayItems} />
      </div>

      <div className="hidden sm:block">
        <FixedRowEntitySection
          title={t("pages.profile.recentlyListenedArtists")}
          items={displayItems}
          listPageItems={listPageItems}
          noticeSlot={noticeSlot}
        />
      </div>
    </div>
  );
};

export default RecentlyListenedArtists;
