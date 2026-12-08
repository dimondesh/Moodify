import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Play } from "lucide-react";
import type { SearchResults } from "@moodify/shared/api/search";
import type { Song } from "@moodify/shared/types";
import { CoverImage } from "@/components/CoverImage";
import HeroCard from "@/components/HeroCard";
import { Button } from "@/components/ui/button";
import Equalizer from "@/components/ui/equalizer";
import { useAddRecentSearch } from "@/hooks/queries/useSearch";
import { CDN_DEFAULT_ALBUM_COVER, CDN_DEFAULT_ARTIST_IMAGE } from "@/lib/cdn";
import { cn, formatDuration } from "@/lib/utils";
import { SaveSongToLibraryControl } from "@/layout/SaveSongToLibraryControl";
import UniversalPlayButton from "@/layout/UniversalPlayButton";
import { useAuthStore } from "@/stores/useAuthStore";
import { usePlayerStore } from "@/stores/usePlayerStore";

const SIDE_SONGS = 4;

const artistNames = (item: { artist: { name: string }[] }) =>
  item.artist.map((a) => a.name).join(", ");

/**
 * The single best match. On desktop it sits beside the next songs, laid out
 * like the profile page's top tracks; on phones the card stands on its own.
 */
const TopResult = ({
  results,
  isMobile,
  onShowAllSongs,
}: {
  results: SearchResults;
  isMobile: boolean;
  onShowAllSongs: () => void;
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mutate: addRecentSearch } = useAddRecentSearch();
  const { currentSong, isPlaying, playAlbum, togglePlay } = usePlayerStore();
  const user = useAuthStore((s) => s.user);
  const { top, songs, albums, artists } = results;

  const song = songs.find((s) => top?.kind === "song" && s._id === top.id);
  const album = albums.find((a) => top?.kind === "album" && a._id === top.id);
  const artist = artists.find(
    (a) => top?.kind === "artist" && a._id === top.id,
  );
  const entity = song ?? album ?? artist;
  if (!top || !entity) return null;

  const title = artist ? artist.name : (song ?? album)!.title;
  let subtitle = t(`searchpage.kind.${top.kind}`);
  const by = song ?? album;
  if (by) subtitle += ` • ${artistNames(by)}`;

  const sideSongs = isMobile
    ? []
    : songs.filter((s) => s._id !== entity._id).slice(0, SIDE_SONGS);

  const open = () => {
    addRecentSearch({
      itemId: entity._id,
      itemType: song ? "Song" : album ? "Album" : "Artist",
    });
    if (artist) navigate(`/artists/${artist._id}`);
    else if (album) navigate(`/albums/${album._id}`);
    else if (song?.albumId) navigate(`/albums/${song.albumId}`);
  };

  const playSong = (target: Song) => {
    if (currentSong?._id === target._id) {
      togglePlay();
      return;
    }
    addRecentSearch({ itemId: target._id, itemType: "Song" });
    playAlbum(songs, songs.indexOf(target));
  };

  return (
    <section className="mb-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg sm:text-xl font-bold text-white">
          {t("searchpage.topResult")}
        </h2>
        {sideSongs.length > 0 && (
          <Button
            variant="link"
            className="h-auto p-0 text-sm text-zinc-400 hover:text-white"
            onClick={onShowAllSongs}
          >
            {t("searchpage.showAll")}
          </Button>
        )}
      </div>
      {/* Half width even with nothing beside it, so the card never stretches. */}
      <div className="grid gap-2 xl:grid-cols-2 xl:gap-4">
        <HeroCard
          entity={entity}
          defaultUrl={
            artist ? CDN_DEFAULT_ARTIST_IMAGE : CDN_DEFAULT_ALBUM_COVER
          }
          round={Boolean(artist)}
          accent={entity.coverAccentHex || "#52525b"}
          onClick={open}
          className={cn(sideSongs.length === 0 && "max-w-xl xl:max-w-none")}
          action={
            <UniversalPlayButton
              entity={entity}
              entityType={top.kind}
              songs={song ? songs : undefined}
              variant="plain"
            />
          }
        >
          <h3 className="line-clamp-2 text-xl sm:text-2xl font-bold text-white">
            {title}
          </h3>
          <p className="mt-1 truncate text-sm text-zinc-300">{subtitle}</p>
          {song?.lyricsMatch && (
            <p className="mt-1 line-clamp-2 text-xs italic text-zinc-300">
              «{song.lyricsMatch}»
            </p>
          )}
        </HeroCard>

        {sideSongs.length > 0 && (
          <div className="flex min-w-0 flex-col justify-center gap-2">
            {sideSongs.map((item) => {
              const isCurrent = currentSong?._id === item._id;
              return (
                <div
                  key={item._id}
                  className="group flex cursor-pointer items-center gap-4 rounded-md p-2 hover:bg-zinc-800/50"
                  onClick={() => playSong(item)}
                >
                  <div className="relative size-12 shrink-0">
                    <CoverImage
                      entity={item}
                      size="thumb"
                      defaultUrl={CDN_DEFAULT_ALBUM_COVER}
                      alt={item.title}
                      className="size-full rounded-md object-cover"
                    />
                    <span
                      className={cn(
                        "absolute inset-0 flex items-center justify-center rounded-md bg-black/50",
                        !isCurrent && "opacity-0 group-hover:opacity-100",
                      )}
                    >
                      {isCurrent && isPlaying ? (
                        <Equalizer />
                      ) : (
                        <Play className="size-4 fill-current text-white" />
                      )}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-semibold text-white">
                      {item.title}
                    </h3>
                    <p className="truncate text-sm text-zinc-400">
                      {artistNames(item)}
                      {item.lyricsMatch && ` • «${item.lyricsMatch}»`}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-sm text-zinc-400">
                    <span>{formatDuration(item.duration ?? 0)}</span>
                    {/* Saving must not also start playback. */}
                    <span onClick={(e) => e.stopPropagation()}>
                      <SaveSongToLibraryControl
                        song={item}
                        disabled={!user}
                        iconClassName="h-4 w-4"
                      />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

export default TopResult;
