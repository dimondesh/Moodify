// src/pages/SearchPage/SearchPage.tsx

import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import AlbumGrid from "./AlbumGrid";
import SongGrid from "./SongGrid";
import PlaylistGrid from "./PlaylistGrid";
import ArtistGrid from "./ArtistGrid";
import UserGrid from "./UserGrid";
import TopResult from "./TopResult";
import { useTranslation } from "react-i18next";
import { Helmet } from "react-helmet-async";
import HubBrowseGrid from "./HubBrowseGrid";
import SearchResultsSkeleton from "@/components/ui/skeletons/SearchResultsSkeleton";
import SearchBox from "@/components/search/SearchBox";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { MOBILE_MEDIA_QUERY } from "@/constants/breakpoints";
import { cn } from "@/lib/utils";
import { useSearchQuery } from "@/hooks/queries/useSearch";

const CATEGORIES = [
  "songs",
  "artists",
  "albums",
  "playlists",
  "users",
] as const;
type Category = (typeof CATEGORIES)[number];

const SearchPage = () => {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const queryParam = searchParams.get("q") || "";
  const isMobile = useMediaQuery(MOBILE_MEDIA_QUERY);

  const {
    data: searchResults,
    isPending: isSearchPending,
    error: searchError,
  } = useSearchQuery(queryParam);

  // The tab belongs to the query it was picked for.
  const [picked, setPicked] = useState<{ query: string; tab: Category } | null>(
    null,
  );

  const isSearchLoading = isSearchPending && !searchResults;
  const error = searchError?.message ?? null;
  const songs = searchResults?.songs ?? [];
  const albums = searchResults?.albums ?? [];
  const playlists = searchResults?.playlists ?? [];
  const artists = searchResults?.artists ?? [];
  const users = searchResults?.users ?? [];

  const title = queryParam
    ? `${t("common.resultsFor")} "${queryParam}"`
    : t("common.searchMusic");
  const description = queryParam
    ? `Find artists, songs, albums, and playlists for "${queryParam}" on Moodify Music.`
    : "Search for your favorite songs, artists, albums, playlists, and users on Moodify Music.";

  const found = { songs, artists, albums, playlists, users };
  const tabs = CATEGORIES.filter((category) => found[category].length > 0);
  const hasResults = tabs.length > 0;
  const tab =
    picked?.query === queryParam && tabs.includes(picked.tab)
      ? picked.tab
      : null;
  // On desktop the first songs sit beside the top result instead of a grid.
  const songsBesideTop = tab === null && !isMobile && Boolean(searchResults?.top);
  // A section holding nothing but the top result would only repeat the card.
  const repeatsTop = (category: Category) =>
    tab === null &&
    !isMobile &&
    found[category].length === 1 &&
    found[category][0]._id === searchResults?.top?.id;
  const visible = (category: Category) =>
    found[category].length > 0 &&
    (tab === null || tab === category) &&
    !repeatsTop(category);

  return (
    <>
      <Helmet>
        <title>{`${title}`}</title>
        <meta name="description" content={description} />
      </Helmet>
      <main className="min-h-screen pb-40 lg:pb-0 bg-[#0f0f0f]">
        <div className="py-6 px-4 sm:px-6">
          {isMobile && (
            <div className="mb-6">
              <SearchBox
                emptyPath="/search"
                inputClassName="w-full bg-zinc-800/50 rounded-full py-2 pl-10 pr-4 text-base text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-[#8b5cf6] transition duration-150 ease-in-out"
              />
            </div>
          )}
          {queryParam ? (
            <h1 className="hidden md:block text-2xl sm:text-3xl font-bold mb-6 text-center text-white">
              {t("searchpage.resultsFor")} "{queryParam}"
            </h1>
          ) : (
            <>
              <HubBrowseGrid />
            </>
          )}

          {queryParam && isSearchLoading && <SearchResultsSkeleton />}
          {error && <p className="text-red-500">{t("errors.somethingWentWrong")}</p>}

          {queryParam && !isSearchLoading && !error && !hasResults && (
            <p className="text-gray-400 text-center">
              {t("searchpage.noResults")}
            </p>
          )}

          {queryParam && !isSearchLoading && !error && hasResults && (
            <>
              <div className="mb-5 flex gap-2 overflow-x-auto hide-scrollbar">
                {tabs.map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={tab === key}
                    onClick={() =>
                      setPicked(
                        tab === key ? null : { query: queryParam, tab: key },
                      )
                    }
                    className={cn(
                      "shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                      tab === key
                        ? "bg-white text-black"
                        : "bg-white/5 text-white hover:bg-white/10",
                    )}
                  >
                    {t(`searchpage.${key}`)}
                  </button>
                ))}
              </div>
              {tab === null && searchResults && (
                <TopResult
                  results={searchResults}
                  isMobile={isMobile}
                  onShowAllSongs={() =>
                    setPicked({ query: queryParam, tab: "songs" })
                  }
                />
              )}
              {visible("artists") && (
                <ArtistGrid
                  title={t("searchpage.artists")}
                  artists={artists}
                  isLoading={false}
                  expanded={tab !== null}
                />
              )}
              {visible("songs") && !songsBesideTop && (
                <SongGrid
                  title={t("searchpage.songs")}
                  songs={songs}
                  isLoading={false}
                  expanded={tab !== null}
                />
              )}
              {visible("albums") && (
                <AlbumGrid
                  title={t("searchpage.albums")}
                  albums={albums}
                  isLoading={false}
                  expanded={tab !== null}
                />
              )}
              {visible("playlists") && (
                <PlaylistGrid
                  title={t("searchpage.playlists")}
                  playlists={playlists}
                  isLoading={false}
                  expanded={tab !== null}
                />
              )}
              {visible("users") && (
                <UserGrid
                  title={t("searchpage.users")}
                  users={users}
                  isLoading={false}
                  expanded={tab !== null}
                />
              )}
            </>
          )}
        </div>
      </main>
    </>
  );
};

export default SearchPage;
