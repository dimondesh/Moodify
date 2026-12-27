/**
 * The first `limit` items with at most `max` per main artist, order kept. An id met twice
 * counts once.
 */
export const capPerArtist = (items, { max, limit }) => {
  const seen = new Set();
  const perArtist = new Map();
  const result = [];
  for (const item of items) {
    if (result.length >= limit) break;
    const id = String(item._id);
    if (seen.has(id)) continue;
    seen.add(id);
    const main = [item.artist].flat()[0];
    const artist = String(main?._id ?? main ?? id);
    const count = perArtist.get(artist) ?? 0;
    if (count >= max) continue;
    perArtist.set(artist, count + 1);
    result.push(item);
  }
  return result;
};
