const WEB_LINK =
  /^(?:https?:\/\/)?open\.spotify\.com\/(?:intl-[a-z-]+\/)?album\/([a-z0-9]{22})(?:[/?#]|$)/i;
const URI = /^spotify:album:([a-z0-9]{22})$/i;

/** Album id from a Spotify link or URI; null for anything else. */
export const parseSpotifyAlbumId = (link) => {
  if (typeof link !== "string") return null;
  const text = link.trim();
  return (text.match(WEB_LINK) || text.match(URI))?.[1] ?? null;
};
