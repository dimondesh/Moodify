import type { TrackFeedback } from "../api/music";
import type { Playlist } from "../types";
import { isGeneratedPlaylistType } from "./playlistKinds";

/**
 * Cached data under `["playlists"]` without the rejected song, so it leaves the
 * screen before any refetch. Everything that isn't an affected system playlist
 * comes back as it was.
 */
export function withoutFeedbackSong(data: unknown, songId: string, feedback: TrackFeedback): unknown {
  const playlist = data as Playlist | undefined;
  if (!playlist || Array.isArray(playlist) || !Array.isArray(playlist.songs)) return data;
  if (!isGeneratedPlaylistType(playlist.type)) return data;
  if (feedback.kind === "hide" && playlist._id !== feedback.playlistId) return data;
  return { ...playlist, songs: playlist.songs.filter((song) => song._id !== songId) };
}

/** Does this playlist show the song that the feedback removes? For downloaded copies. */
export function isAffectedByFeedback(playlist: Playlist, songId: string, feedback: TrackFeedback): boolean {
  return (
    Boolean(playlist.songs?.some((song) => song._id === songId)) &&
    withoutFeedbackSong(playlist, songId, feedback) !== playlist
  );
}
