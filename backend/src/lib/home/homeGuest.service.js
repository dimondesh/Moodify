import { Playlist } from "../../models/playlist.model.js";
import { GenreNode } from "../../models/genreNode.model.js";
import { MoodContext } from "../../models/moodContext.model.js";
import { applySystemPlaylistCoverAccent } from "../../constants/cdn.js";
import { populateTracks, withFlatSongs } from "../playlists/playlistTracks.js";
import { getTrendingArtists, getTrendingAlbums } from "./trending.service.js";
import { arrangeGuestMixes } from "./guestMixes.js";

const HOME_SECTION_LIMIT = 12;

/** The global mixes are built from the sound of songs, so no listener can fill them. */
const loadGuestMixes = async () => {
  const [mixes, nodes, contexts] = await Promise.all([
    Playlist.find({
      owner: null,
      isPublic: true,
      type: { $in: ["GENRE_MIX", "MOOD_MIX"] },
    })
      .select("type sourceKey lastGeneratedAt")
      .lean(),
    GenreNode.find().sort({ level: 1, _id: 1 }).select("slug").lean(),
    MoodContext.find().sort({ order: 1 }).select("slug").lean(),
  ]);
  const arranged = arrangeGuestMixes(mixes, {
    genreSlugs: nodes.map((n) => n.slug),
    moodSlugs: contexts.map((c) => c.slug),
    limit: HOME_SECTION_LIMIT,
  });

  const ids = Object.values(arranged)
    .flat()
    .map((mix) => mix._id);
  const full = await Playlist.find({ _id: { $in: ids } })
    .select("-embedding")
    .populate(populateTracks())
    .lean();
  const byId = new Map(
    full.map((mix) => [
      String(mix._id),
      {
        ...applySystemPlaylistCoverAccent(withFlatSongs(mix)),
        itemType: "playlist",
      },
    ]),
  );
  const hydrate = (list) =>
    list.map((mix) => byId.get(String(mix._id))).filter(Boolean);
  return { moods: hydrate(arranged.moods), genres: hydrate(arranged.genres) };
};

export const buildGuestHomeSections = async () => {
  const [mixes, trendingArtists, trendingAlbums] = await Promise.all([
    loadGuestMixes(),
    getTrendingArtists(HOME_SECTION_LIMIT),
    getTrendingAlbums(HOME_SECTION_LIMIT),
  ]);

  return [
    { id: "moodMixes", items: mixes.moods },
    {
      id: "trendingAlbums",
      items: (trendingAlbums ?? []).map((album) => ({
        ...album,
        itemType: "album",
      })),
    },
    {
      id: "trendingArtists",
      items: (trendingArtists ?? []).map((artist) => ({
        ...artist,
        itemType: "artist",
      })),
    },
    { id: "mixes", items: mixes.genres },
  ];
};

export const getGuestHomeData = async () => ({
  mode: "guest",
  sections: await buildGuestHomeSections(),
});
