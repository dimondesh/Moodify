// frontend/src/pages/ArtistPage/ArtistPage.tsx

import { useMemo, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button";
import { Play, UserPlus, UserCheck, Pause, RadioTower } from "lucide-react";
import ArtistPageSkeleton from "@/components/ui/skeletons/ArtistPageSkeleton";
import { usePlayerStore } from "../../stores/usePlayerStore";
import toast from "react-hot-toast";
import { useLibraryStore } from "../../stores/useLibraryStore";
import type { Song, Album } from "@moodify/shared/types";
import { useTranslation } from "react-i18next";
import { listensKey } from "@moodify/shared/lib/listens";
import SectionHeader from "@/components/SectionHeader";
import { Helmet } from "react-helmet-async";
import { useArtist } from "@/hooks/queries";
import { getImageUrlByKey } from "@/lib/imageUrl";
import { CDN_DEFAULT_ARTIST_IMAGE } from "@/lib/cdn";
import HorizontalSection from "../HomePage/HorizontalSection";
import { useAuthStore } from "@/stores/useAuthStore";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { MOBILE_MEDIA_QUERY } from "@/constants/breakpoints";
import { CollectionSongList } from "@/components/CollectionSongList/CollectionSongList";
import { EntityShuffleButton } from "@/components/EntityShuffleButton";

const ArtistPage = () => {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const isMobile = useMediaQuery(MOBILE_MEDIA_QUERY);
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { currentSong, isPlaying, playAlbum, setCurrentSong, togglePlay } =
    usePlayerStore();
  const { isArtistFollowed, toggleArtistFollow } =
    useLibraryStore();

  const {
    data: artistData,
    isPending: loading,
    error,
    refetch,
  } = useArtist(id);
  const artist = artistData?.artist;
  const artistAppearsOn = artistData?.appearsOn ?? [];
  const isAppearsOnLoading = loading;

  const { popularSongs, albums, singlesAndEps } = useMemo(() => {
    const allArtistSongs: Song[] = artist?.songs || [];
    const allArtistAlbums: Album[] = artist?.albums || [];
    return {
      popularSongs: allArtistSongs.slice(0, 5),
      albums: allArtistAlbums.filter((album) => album.type === "Album"),
      singlesAndEps: allArtistAlbums.filter(
        (album) => album.type === "Single" || album.type === "EP",
      ),
    };
  }, [artist]);

  const albumsItems = useMemo(
    () =>
      albums.map((album) => ({
        ...album,
        songs: [],
        itemType: "album" as const,
      })),
    [albums],
  );

  const singlesAndEpsItems = useMemo(
    () =>
      singlesAndEps.map((album) => ({
        ...album,
        songs: [],
        itemType: "album" as const,
      })),
    [singlesAndEps],
  );

  const appearsOnItems = useMemo(
    () =>
      artistAppearsOn.map((album) => ({
        ...album,
        songs: [],
        itemType: "album" as const,
      })),
    [artistAppearsOn],
  );

  const handleShowAllAlbums = useCallback(() => {
    navigate("/list", {
      state: {
        title: t("pages.artist.albums"),
        items: albumsItems,
      },
    });
  }, [navigate, t, albumsItems]);

  const handleShowAllSinglesAndEps = useCallback(() => {
    navigate("/list", {
      state: {
        title: t("pages.artist.singlesAndEps"),
        items: singlesAndEpsItems,
      },
    });
  }, [navigate, t, singlesAndEpsItems]);

  const handleShowAllAppearsOn = useCallback(() => {
    navigate("/list", {
      state: {
        title: t("pages.artist.appearsOn"),
        items: appearsOnItems,
      },
    });
  }, [navigate, t, appearsOnItems]);

  const isAnyPopularSongPlaying = useMemo(
    () =>
      isPlaying && popularSongs.some((song) => song._id === currentSong?._id),
    [isPlaying, popularSongs, currentSong],
  );

  const artistPlaybackContext = useCallback(
    () => ({
      type: "artist" as const,
      entityId: artist?._id,
      entityTitle: artist?.name,
      supportsSmartShuffle: false,
    }),
    [artist?._id, artist?.name],
  );

  const handlePlayArtistSongs = useCallback(() => {
    if (popularSongs.length === 0) {
      toast.error("No popular songs available to play.");
      return;
    }
    if (isAnyPopularSongPlaying) togglePlay();
    else
      playAlbum(popularSongs, 0, artistPlaybackContext());
  }, [popularSongs, isAnyPopularSongPlaying, togglePlay, playAlbum, artistPlaybackContext]);

  const handlePlaySong = useCallback(
    (index: number) => {
      const song = popularSongs[index];
      if (!song) return;
      if (currentSong?._id === song._id) togglePlay();
      else {
        setCurrentSong(song);
        playAlbum(popularSongs, index, artistPlaybackContext());
      }
    },
    [currentSong, togglePlay, setCurrentSong, playAlbum, popularSongs, artistPlaybackContext],
  );

  const handleArtistClick = useCallback(
    (artistId: string) => navigate(`/artists/${artistId}`),
    [navigate],
  );

  const handleAlbumClick = useCallback(
    (albumId: string | null | undefined) => {
      if (albumId) navigate(`/albums/${albumId}`);
    },
    [navigate],
  );

  const getPopularSongPlaysLabel = useCallback(
    (song: Song) =>
      `${(song.playCount ?? 0).toLocaleString(i18n.language)} ${t(listensKey(song.playCount ?? 0, i18n.language))}`,
    [t, i18n.language],
  );


  const openRadio = () => navigate(`/radio/artist/${artist?._id}`);

  const handleToggleFollow = useCallback(async () => {
    if (!artist || !id) return;
    try {
      await toggleArtistFollow(artist._id);
      void refetch();
    } catch (e) {
      toast.error(t("common.failedToChangeFollowStatus"));
      console.error("Error toggling artist follow:", e);
    }
  }, [artist, id, toggleArtistFollow, refetch, t]);

  if (loading) {
    return (
      <main className="h-full">
        <ArtistPageSkeleton />
      </main>
    );
  }

  if (error) {
    return (
      <main className="flex items-center justify-center h-full text-red-500">
        <p>{t("errors.somethingWentWrong")}</p>
      </main>
    );
  }

  if (!artist) {
    return (
      <main className="flex items-center justify-center h-full text-zinc-400">
        <p>{t("pages.artist.notFound")}</p>
      </main>
    );
  }
  const metaDescription = `Listen to ${
    artist.name
  } on Moodify Music. Discover popular tracks, albums, and the full discography. ${
    artist.bio ? artist.bio.substring(0, 120) + "..." : ""
  }`;

  return (
    <>
      <Helmet>
        <title>{`${artist.name} | Слушать на Moodify Music`}</title>
        <meta name="description" content={metaDescription} />

        {/* Open Graph / Facebook / Telegram - чтобы ссылка была красивой */}
        <meta property="og:type" content="music.musician" />
        <meta property="og:title" content={artist.name} />
        <meta
          property="og:description"
          content={`Слушай треки ${artist.name} бесплатно на Moodify Music.`}
        />
        <meta
          property="og:image"
          content={getImageUrlByKey(artist, "large", CDN_DEFAULT_ARTIST_IMAGE)}
        />
        <meta property="og:url" content={window.location.href} />

        {/* Twitter Card */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={artist.name} />
        <meta
          name="twitter:image"
          content={getImageUrlByKey(artist, "large", CDN_DEFAULT_ARTIST_IMAGE)}
        />
      </Helmet>
      <div className="bg-[#0f0f0f] overflow-y-auto h-full hide-scrollbar pb-30 lg:pb-0">
        <div className="relative w-full h-[340px] sm:h-[300px] md:h-[300px] lg:h-[450px]">
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: `url(${getImageUrlByKey(artist, "large", CDN_DEFAULT_ARTIST_IMAGE)})`,
            }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/30 to-[#0f0f0f] z-0" />
          <div className="relative z-10 h-full flex flex-col justify-end px-6 sm:px-10 pb-6 sm:pb-10">
            <p className="text-white text-sm font-semibold uppercase mb-2">
              {t("pages.artist.type")}
            </p>
            <h1 className="text-white text-4xl sm:text-6xl md:text-7xl font-bold leading-tight">
              {artist.name}
            </h1>
            <div className="mt-4 flex items-center gap-4">
              <Button
                className="bg-white hover:bg-white/90 text-black rounded-full h-12 w-12 sm:h-14 sm:w-14 flex items-center justify-center transition-transform hover:scale-105"
                onClick={handlePlayArtistSongs}
                title={
                  isAnyPopularSongPlaying
                    ? t("pages.artist.actions.pause")
                    : `${t("pages.artist.actions.play")} ${artist.name}`
                }
              >
                {isAnyPopularSongPlaying ? (
                  <Pause className="h-7 w-7 fill-current" />
                ) : (
                  <Play className="h-7 w-7 fill-current!" />
                )}
              </Button>
              {artist._id && (
                <EntityShuffleButton
                  entityType="artist"
                  entityId={artist._id}
                  supportsSmartShuffle={false}
                  variant="page"
                />
              )}
              <Button
                variant="outline"
                className="rounded-full px-4 py-2 text-white border-[#2a2a2a] hover:border-primary hover:text-primary flex items-center gap-2"
                onClick={handleToggleFollow}
              >
                {isArtistFollowed(artist._id) ? (
                  <>
                    <UserCheck className="h-5 w-5" />
                    {t("pages.artist.actions.following")}
                  </>
                ) : (
                  <>
                    <UserPlus className="h-5 w-5" />
                    {t("pages.artist.actions.follow")}
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="rounded-full text-white border-[#2a2a2a] hover:border-primary hover:text-primary"
                onClick={openRadio}
                title={t("radio.artist")}
                aria-label={t("radio.artist")}
              >
                <RadioTower className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-8">
          {popularSongs.length > 0 && (
            <div>
              <SectionHeader title={t("pages.artist.popular")} />
              <CollectionSongList
                songs={popularSongs}
                context="album"
                isMobile={isMobile}
                currentSongId={currentSong?._id}
                isPlaying={isPlaying}
                onPlay={handlePlaySong}
                onArtistClick={handleArtistClick}
                onAlbumClick={handleAlbumClick}
                dateHeaderKey="pages.artist.headers.plays"
                getDateLabel={getPopularSongPlaysLabel}
                getMobileSubtitle={getPopularSongPlaysLabel}
                mobileVariant="artist"
                isLoggedIn={Boolean(user)}
                showDesktopHeader={false}
                dimBackground={false}
              />
            </div>
          )}
          {popularSongs.length > 0 && (
            <button
              type="button"
              onClick={openRadio}
              className="flex w-full max-w-md items-center gap-4 rounded-md bg-zinc-800/40 p-3 text-left transition-colors hover:bg-zinc-800/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <img
                src={getImageUrlByKey(artist, "card", CDN_DEFAULT_ARTIST_IMAGE)}
                alt=""
                className="size-16 shrink-0 rounded-full object-cover"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-white">
                  {t("radio.title", { name: artist.name })}
                </span>
                <span className="block truncate text-sm text-zinc-400">
                  {t("radio.description", { name: artist.name })}
                </span>
              </span>
              <RadioTower className="mr-2 size-5 shrink-0 text-zinc-400" />
            </button>
          )}
          <HorizontalSection
            title={t("pages.artist.albums")}
            items={albumsItems}
            isLoading={loading}
            limit={6}
            onShowAll={handleShowAllAlbums}
          />
          <HorizontalSection
            title={t("pages.artist.singlesAndEps")}
            items={singlesAndEpsItems}
            isLoading={loading}
            limit={6}
            onShowAll={handleShowAllSinglesAndEps}
          />
          <HorizontalSection
            title={t("pages.artist.appearsOn")}
            items={appearsOnItems}
            isLoading={isAppearsOnLoading}
            limit={6}
            onShowAll={handleShowAllAppearsOn}
          />
          {artist.bio && (
            <div>
              <h2 className="text-2xl font-bold text-white mb-4">
                {t("pages.artist.about")} {artist.name}
              </h2>
              <p className="text-zinc-300 whitespace-pre-wrap">{artist.bio}</p>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export default ArtistPage;
