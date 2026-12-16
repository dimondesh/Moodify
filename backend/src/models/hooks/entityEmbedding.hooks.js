import { EMBEDDING_DIM } from "../../constants/embedding.js";

const hooksEnabled = () => process.env.SKIP_EMBEDDING_HOOKS !== "1";

const fireAndForget = (promise) => {
  void promise.catch((err) =>
    console.error("[EntityEmbeddingHooks]", err),
  );
};

const loadRecommendationService = () =>
  import("../../lib/recommendations/recommendation.service.js");

const hasValidSongEmbedding = (doc) => {
  const emb = doc?.audioFeatures?.embedding;
  return Array.isArray(emb) && emb.length === EMBEDDING_DIM;
};

/** Ingest/admin assign the whole audioFeatures object — use isModified, not isDirectModified. */
export const songSaveTouchesTrackEmbedding = (doc) =>
  doc.isModified("audioFeatures.embedding");

export const songSaveShouldRefreshRelated = (doc) =>
  songSaveTouchesTrackEmbedding(doc) || doc.isModified("artist");

const refreshAlbumEmbedding = (albumId) => {
  if (!albumId || !hooksEnabled()) return;
  fireAndForget(
    loadRecommendationService().then(({ updateAlbumEmbedding }) =>
      updateAlbumEmbedding(albumId),
    ),
  );
};

const refreshPlaylistEmbedding = (playlistId) => {
  if (!playlistId || !hooksEnabled()) return;
  fireAndForget(
    loadRecommendationService().then(({ updatePlaylistEmbedding }) =>
      updatePlaylistEmbedding(playlistId),
    ),
  );
};

const refreshArtistEmbedding = (artistId) => {
  if (!artistId || !hooksEnabled()) return;
  fireAndForget(
    loadRecommendationService().then(({ updateArtistEmbedding }) =>
      updateArtistEmbedding(artistId),
    ),
  );
};

const updateTouchesSongs = (update) => {
  if (!update || typeof update !== "object") return false;
  return (
    update.songs !== undefined ||
    update.$set?.songs !== undefined ||
    update.$push?.songs !== undefined ||
    update.$pull?.songs !== undefined ||
    update.$addToSet?.songs !== undefined
  );
};

const refreshSongRelatedEmbeddings = async (songDoc, previousArtistIds = []) => {
  const { Playlist } = await import("../playlist.model.js");
  const { updateAlbumEmbedding, updateArtistEmbedding, updatePlaylistEmbedding } =
    await import("../../lib/recommendations/recommendation.service.js");

  const tasks = [];

  if (songDoc.albumId) {
    tasks.push(updateAlbumEmbedding(songDoc.albumId));
  }

  const artistIds = new Set([
    ...(songDoc.artist || []).map((id) => id.toString()),
    ...(previousArtistIds || []).map((id) => id.toString()),
  ]);
  for (const artistId of artistIds) {
    tasks.push(updateArtistEmbedding(artistId));
  }

  const playlists = await Playlist.find({ songs: songDoc._id })
    .select("_id")
    .lean();
  for (const playlist of playlists) {
    tasks.push(updatePlaylistEmbedding(playlist._id));
  }

  await Promise.all(tasks);
};

/** One recompute per album, artist and playlist, however many songs went. */
const refreshDeletedSongs = async (songs) => {
  const { Playlist } = await import("../playlist.model.js");
  const { updateAlbumEmbedding, updateArtistEmbedding, updatePlaylistEmbedding } =
    await import("../../lib/recommendations/recommendation.service.js");

  const unique = (ids) => [...new Set(ids.filter(Boolean).map(String))];
  const playlists = await Playlist.find({
    songs: { $in: songs.map((s) => s._id) },
  })
    .select("_id")
    .lean();

  await Promise.all([
    ...unique(songs.map((s) => s.albumId)).map(updateAlbumEmbedding),
    ...unique(songs.flatMap((s) => s.artist || [])).map(updateArtistEmbedding),
    ...playlists.map((p) => updatePlaylistEmbedding(p._id)),
  ]);
};

/** Must run before `mongoose.model()`: a compiled model ignores later hooks. */
export function registerSongHooks(songSchema) {
  // isModified() is already reset in post("save"), so read it here.
  songSchema.pre("save", async function () {
    this._wasNew = this.isNew;
    this._albumChanged = this.isModified("albumId");
    this._refreshRelated = songSaveShouldRefreshRelated(this);
    this._previousAlbumId = null;
    this._previousArtistIds = [];
    if (this.isNew) return;

    const artistChanged = this.isModified("artist");
    if (!this._albumChanged && !artistChanged) return;

    const prior = await this.constructor
      .findById(this._id)
      .select("albumId artist")
      .lean();

    if (this._albumChanged) this._previousAlbumId = prior?.albumId ?? null;
    if (artistChanged) this._previousArtistIds = prior?.artist ?? [];
  });

  songSchema.post("save", function () {
    // Shell create (ingest/admin): no track vector yet — wait for the audioFeatures save.
    // Avoids racing a null entity embedding write over the follow-up refresh.
    if (this._wasNew && !hasValidSongEmbedding(this)) return;

    if (this._albumChanged) {
      refreshAlbumEmbedding(this.albumId);
      refreshAlbumEmbedding(this._previousAlbumId);
    }

    if (this._refreshRelated) {
      fireAndForget(refreshSongRelatedEmbeddings(this, this._previousArtistIds));
    }
  });

  songSchema.post("deleteOne", { document: true, query: false }, function () {
    refreshAlbumEmbedding(this.albumId);
    fireAndForget(refreshSongRelatedEmbeddings(this));
  });

  // The matching songs are gone by post time, so collect their relations first.
  songSchema.pre("deleteMany", async function () {
    if (!hooksEnabled()) return;
    this._deletedSongs = await this.model
      .find(this.getFilter())
      .select("albumId artist")
      .lean();
  });

  songSchema.post("deleteMany", function () {
    if (!this._deletedSongs?.length) return;
    fireAndForget(refreshDeletedSongs(this._deletedSongs));
  });

  songSchema.post("findOneAndDelete", function (doc) {
    if (!doc) return;
    refreshAlbumEmbedding(doc.albumId);
    fireAndForget(refreshSongRelatedEmbeddings(doc));
  });
}

/** Must run before `mongoose.model()`, like `registerSongHooks`. */
export function registerPlaylistHooks(playlistSchema) {
  playlistSchema.pre("save", function () {
    this._songsChanged = this.isModified("songs");
  });

  playlistSchema.post("save", function () {
    if (this._songsChanged) {
      refreshPlaylistEmbedding(this._id);
    }
  });

  playlistSchema.post("findOneAndUpdate", function (doc) {
    if (!doc) return;
    if (updateTouchesSongs(this.getUpdate())) {
      refreshPlaylistEmbedding(doc._id);
    }
  });
}
