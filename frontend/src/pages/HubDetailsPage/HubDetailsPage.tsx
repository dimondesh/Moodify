import { useCallback, useMemo } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Helmet } from "react-helmet-async";
import HubDetailsSkeleton from "@/components/ui/skeletons/HubDetailsSkeleton";
import HorizontalSection from "../HomePage/HorizontalSection";
import { useHub } from "@/hooks/queries";
import { getHubDisplayName } from "@/lib/entitySection";
import { cn } from "@/lib/utils";
import HubChips from "./HubChips";
import type { Album, Artist, Playlist } from "@moodify/shared/types";

const HubDetailsPage = () => {
  const { t, i18n } = useTranslation();
  const { hubId } = useParams<{ hubId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const style = searchParams.get("style");
  const language = searchParams.get("language");
  const { data, isPending, isPlaceholderData, error } = useHub(hubId, {
    style,
    language,
  });

  const hub = data?.hub;
  const displayName = hub ? getHubDisplayName(hub, i18n.language) : "";

  // Replace, not push: "back" leaves the hub instead of undoing chips.
  const setFilter = useCallback(
    (key: "style" | "language", value: string | null) => {
      setSearchParams(
        (params) => {
          if (value) params.set(key, value);
          else params.delete(key);
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const albumPreviewItems = useMemo(
    () =>
      (data?.albums?.preview ?? []).map((album: Album) => ({
        ...album,
        songs: album.songs ?? [],
        itemType: "album" as const,
      })),
    [data?.albums?.preview],
  );

  const albumAllItems = useMemo(
    () =>
      (data?.albums?.items ?? []).map((album: Album) => ({
        ...album,
        songs: album.songs ?? [],
        itemType: "album" as const,
      })),
    [data?.albums?.items],
  );

  const artistPreviewItems = useMemo(
    () =>
      (data?.artists?.preview ?? []).map((artist: Artist) => ({
        ...artist,
        itemType: "artist" as const,
      })),
    [data?.artists?.preview],
  );

  const artistAllItems = useMemo(
    () =>
      (data?.artists?.items ?? []).map((artist: Artist) => ({
        ...artist,
        itemType: "artist" as const,
      })),
    [data?.artists?.items],
  );

  const playlistPreviewItems = useMemo(
    () =>
      (data?.playlists?.preview ?? []).map((playlist: Playlist) => ({
        ...playlist,
        itemType: "playlist" as const,
      })),
    [data?.playlists?.preview],
  );

  const playlistAllItems = useMemo(
    () =>
      (data?.playlists?.items ?? []).map((playlist: Playlist) => ({
        ...playlist,
        itemType: "playlist" as const,
      })),
    [data?.playlists?.items],
  );

  const handleShowAllAlbums = useCallback(() => {
    navigate("/list", {
      state: { title: t("hubpage.albums"), items: albumAllItems },
    });
  }, [navigate, t, albumAllItems]);

  const handleShowAllArtists = useCallback(() => {
    navigate("/list", {
      state: { title: t("hubpage.artists"), items: artistAllItems },
    });
  }, [navigate, t, artistAllItems]);

  const handleShowAllPlaylists = useCallback(() => {
    navigate("/list", {
      state: { title: t("hubpage.mixes"), items: playlistAllItems },
    });
  }, [navigate, t, playlistAllItems]);

  if (isPending) {
    return <HubDetailsSkeleton />;
  }

  if (error || !data || !hub) {
    return (
      <div className="p-6 text-center text-zinc-400">
        {t("hubpage.notFound")}
      </div>
    );
  }

  // Eased falloff: a linear fade shows a visible edge where the color ends.
  const fade = [100, 97, 90, 78, 63, 47, 32, 19, 9, 3, 0].map(
    (mix, i) => `color-mix(in srgb, ${hub.accentColor} ${mix}%, #121212) ${i * 10}%`,
  );
  const heroGradient = `linear-gradient(to bottom, ${fade.join(", ")})`;

  // A chip counts tracks, the rows need whole releases: a filter can leave none.
  const isEmpty =
    !data.playlists.total && !data.albums.total && !data.artists.total;

  return (
    <>
      <Helmet>
        <title>{displayName}</title>
      </Helmet>
      <div className="relative min-h-screen pb-40 lg:pb-0 bg-[#121212]">
        <div
          className="absolute inset-x-0 top-0 h-[70vh] min-h-[520px] max-h-[760px] pointer-events-none"
          aria-hidden="true"
          style={{ background: heroGradient }}
        />
        <div className="relative z-10">
          <div className="px-4 sm:px-6 pt-8 pb-12 sm:pt-12 sm:pb-20">
            <h1 className="text-white text-4xl sm:text-6xl font-bold leading-tight">
              {displayName}
            </h1>
          </div>

          <div className="px-4 sm:px-6 space-y-2">
            <HubChips
              allLabel={t("hubpage.allStyles")}
              selected={style}
              onSelect={(value) => setFilter("style", value)}
              chips={hub.styles.map((chip) => ({
                value: chip.slug,
                label: getHubDisplayName(
                  { name: chip.slug, localizedNames: chip.localizedNames },
                  i18n.language,
                ),
                disabled: chip.trackCount === 0,
              }))}
            />
            {(language ||
              hub.languages.filter((l) => l.trackCount > 0).length > 1) && (
              <HubChips
                label={t("hubpage.language")}
                allLabel={t("hubpage.allLanguages")}
                selected={language}
                onSelect={(value) => setFilter("language", value)}
                chips={hub.languages.map((chip) => ({
                  value: chip.code,
                  label: t(`hubpage.languages.${chip.code}`, {
                    defaultValue: chip.code.toUpperCase(),
                  }),
                  disabled: chip.trackCount === 0,
                }))}
              />
            )}
          </div>

          <div
            // A new filter starts its rows from the left.
            key={`${data.filters.style}-${data.filters.language}`}
            className={cn(
              "p-4 sm:p-6 space-y-8 transition-opacity",
              isPlaceholderData && "opacity-50",
            )}
          >
            {isEmpty && (
              <p className="py-12 text-center text-zinc-400">
                {t("hubpage.empty")}
              </p>
            )}
            {data.styleSections.map((section) => (
              <HorizontalSection
                key={section.slug}
                title={getHubDisplayName(
                  { name: section.slug, localizedNames: section.localizedNames },
                  i18n.language,
                )}
                items={section.albums.map((album) => ({
                  ...album,
                  songs: album.songs ?? [],
                  itemType: "album" as const,
                }))}
                totalCount={section.albums.length}
                isLoading={false}
                t={t}
              />
            ))}
            <HorizontalSection
              title={t("hubpage.albums")}
              items={albumPreviewItems}
              totalCount={data?.albums?.total}
              isLoading={false}
              t={t}
              onShowAll={handleShowAllAlbums}
            />
            <HorizontalSection
              title={t("hubpage.artists")}
              items={artistPreviewItems}
              totalCount={data?.artists?.total}
              isLoading={false}
              t={t}
              onShowAll={handleShowAllArtists}
            />
            <HorizontalSection
              title={t("hubpage.mixes")}
              items={playlistPreviewItems}
              totalCount={data.playlists.total}
              isLoading={false}
              t={t}
              onShowAll={handleShowAllPlaylists}
            />
          </div>
        </div>
      </div>
    </>
  );
};

export default HubDetailsPage;
