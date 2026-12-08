// frontend/src/pages/SearchPage/UserGrid.tsx
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button";
import type { User } from "@moodify/shared/types";
import SectionGridSkeleton from "../../components/ui/skeletons/PlaylistSkeleton";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { CDN_DEFAULT_USER_IMAGE } from "@/lib/cdn";
import { useTranslation } from "react-i18next";
import { getImageUrlByKey } from "@/lib/imageUrl";

import { useAddRecentSearch } from "@/hooks/queries/useSearch";

type UserGridProps = {
  /** Show every item (the category's own tab). */
  expanded?: boolean;
  title: string;
  users: User[];
  isLoading: boolean;
};

const UserGrid: React.FC<UserGridProps> = ({
  title,
  users,
  isLoading,
  expanded,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [showAll, setShowAll] = useState(false);
  const { mutate: addRecentSearch } = useAddRecentSearch();

  const handleUserClick = (user: User) => {
    addRecentSearch({ itemId: user._id, itemType: "User" });
    navigate(`/users/${user._id}`);
  };

  if (isLoading) return <SectionGridSkeleton />;

  const usersToShow = showAll || expanded ? users : users.slice(0, 5);

  return (
    <div className="mb-8 w-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl sm:text-2xl font-bold text-white">{title}</h2>
        {!expanded && users.length > 5 && (
          <Button
            variant="link"
            className="text-sm text-zinc-400 hover:text-white"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? t("searchpage.showLess") : t("searchpage.showAll")}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {usersToShow.map((user) => (
          <div
            key={user._id}
            className="bg-transparent p-0 rounded-md transition-all group cursor-pointer"
            onClick={() => handleUserClick(user)}
          >
            <div className="relative mb-2">
              <div className="relative aspect-square shadow-lg overflow-hidden rounded-full">
                <Avatar className="h-full w-full">
                  <AvatarImage
                    src={getImageUrlByKey(
                      user,
                      "card",
                      CDN_DEFAULT_USER_IMAGE,
                    )}
                    className="object-cover rounded-full transition-transform duration-300 group-hover:scale-105"
                  />
                  <AvatarFallback>{user.fullName?.[0]}</AvatarFallback>
                </Avatar>
              </div>
            </div>
            <div className="px-1">
              <h3 className="font-semibold text-sm truncate text-center">
                {user.fullName}
              </h3>
              <p className="text-xs text-zinc-400 leading-tight text-center">
                {t("sidebar.subtitle.user")}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default UserGrid;
