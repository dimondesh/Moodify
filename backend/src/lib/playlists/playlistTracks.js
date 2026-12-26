import mongoose from "mongoose";

/**
 * A playlist stores its songs as `tracks`: [{ song, addedBy, addedAt }]. Clients get the
 * flat `songs` they always had, each with addedBy and addedAt: see withFlatSongs.
 */

export const SONG_MINIMAL_SELECT =
  "_id title images coverAccentHex duration playCount albumId createdAt explicit";

export const populateTracks = (select = SONG_MINIMAL_SELECT) => ({
  path: "tracks.song",
  model: "Song",
  select,
  populate: { path: "artist", model: "Artist", select: "name images" },
});

export const populateTrackAuthors = {
  path: "tracks.addedBy",
  model: "User",
  select: "fullName images",
};

/** null author and date: unknown, or a generated playlist. */
export const toTracks = (songIds, addedBy = null, addedAt = null) =>
  songIds.map((song) => ({ song, addedBy, addedAt }));

export const trackSongIds = (playlist) =>
  (playlist?.tracks ?? []).map((track) => track.song).filter(Boolean);

/** A lean playlist as the API returns it. Songs gone from the catalogue are left out. */
export const withFlatSongs = (playlist) => {
  if (!playlist) return playlist;
  const { tracks, ...rest } = playlist;
  return {
    ...rest,
    songs: (tracks ?? [])
      .filter((track) => track.song)
      .map(({ song, addedBy = null, addedAt = null }) =>
        song instanceof mongoose.Types.ObjectId
          ? song
          : { ...song, addedBy, addedAt },
      ),
  };
};
