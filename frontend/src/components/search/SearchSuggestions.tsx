import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  fetchDiscoverSearchPreview,
  type DiscoverTopResult,
} from "@moodify/shared/api/search";
import { queryKeys } from "@moodify/shared/queryKeys";
import { CoverImage } from "@/components/CoverImage";
import useDebounce from "@/hooks/useDebounce";
import { useAddRecentSearch } from "@/hooks/queries/useSearch";
import { CDN_DEFAULT_ALBUM_COVER, CDN_DEFAULT_ARTIST_IMAGE } from "@/lib/cdn";
import { cn } from "@/lib/utils";

const LIMIT = 6;
const ROW =
  "flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-zinc-800/50";
const ITEM_TYPE = { song: "Song", album: "Album", artist: "Artist" } as const;

const SearchSuggestions = ({
  query,
  onSelect,
  onSubmit,
}: {
  query: string;
  onSelect: () => void;
  onSubmit: () => void;
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mutate: addRecentSearch } = useAddRecentSearch();
  const debounced = useDebounce(query, 250);
  const { data } = useQuery({
    queryKey: queryKeys.search.suggest(debounced),
    queryFn: () => fetchDiscoverSearchPreview(debounced, LIMIT),
    enabled: debounced.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
  });

  const open = (item: DiscoverTopResult) => {
    addRecentSearch({ itemId: item._id, itemType: ITEM_TYPE[item.kind] });
    if (item.kind === "artist") navigate(`/artists/${item._id}`);
    else if (item.kind === "album") navigate(`/albums/${item._id}`);
    else if (item.albumId) navigate(`/albums/${item.albumId}`);
    onSelect();
  };

  return (
    <div className="flex flex-col py-1">
      {data?.topResults.map((item) => {
        const title = item.kind === "artist" ? item.name : item.title;
        let subtitle = t(`searchpage.kind.${item.kind}`);
        if (item.kind !== "artist") {
          subtitle += ` • ${item.artist.map((a) => a.name).join(", ")}`;
        }
        const lyrics = item.kind === "song" ? item.lyricsMatch : undefined;
        return (
          <button
            key={`${item.kind}-${item._id}`}
            type="button"
            className={ROW}
            onClick={() => open(item)}
          >
            <CoverImage
              entity={item}
              size="card"
              defaultUrl={
                item.kind === "artist"
                  ? CDN_DEFAULT_ARTIST_IMAGE
                  : CDN_DEFAULT_ALBUM_COVER
              }
              alt=""
              className={cn(
                "h-10 w-10 shrink-0 object-cover",
                item.kind === "artist" ? "rounded-full" : "rounded-md",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-white">
                {title}
              </span>
              <span className="block truncate text-xs text-zinc-400">
                {lyrics ? `«${lyrics}»` : subtitle}
              </span>
            </span>
          </button>
        );
      })}
      <button type="button" className={ROW} onClick={onSubmit}>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center">
          <Search className="h-4 w-4 text-zinc-400" />
        </span>
        <span className="truncate text-sm text-zinc-200">
          {t("searchpage.allResultsFor", { query })}
        </span>
      </button>
    </div>
  );
};

export default SearchSuggestions;
