// src/pages/HomePage/HomePageSkeleton.tsx

import FeaturedGridSkeleton from "../../components/ui/skeletons/FeaturedGridSkeleton";
import HorizontalSectionSkeleton from "./HorizontalSectionSkeleton";

/** `featured`: the song tiles on top. Guests have the mood block there. */
const HomePageSkeleton = ({ featured }: { featured: boolean }) => {
  return (
    <div className="p-2 sm:p-6">
      {featured ? (
        <>
          <div className="hidden md:block h-8 w-48 bg-zinc-800 rounded mb-4 animate-pulse" />
          <FeaturedGridSkeleton />
        </>
      ) : (
        <div className="-mx-2 -mt-2 mb-6 h-[26rem] animate-pulse bg-zinc-900 sm:-mx-6 sm:-mt-6" />
      )}
      <div className="space-y-6 sm:space-y-8">
        <HorizontalSectionSkeleton />
        <HorizontalSectionSkeleton />
      </div>
    </div>
  );
};

export default HomePageSkeleton;
