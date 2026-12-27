import { Artist } from "../../models/artist.model.js";
import { CDN_DEFAULT_ARTIST_IMAGE } from "../../constants/cdn.js";
import { getArtistDataFromSpotify } from "../integrations/spotifyService.js";
import { extractCoverAccentHexFromUrl } from "./coverAccent.service.js";
import {
  deleteImageVariants,
  toImageFields,
  uploadImageVariantsFromSource,
} from "./imageVariants.service.js";

const createArtist = async ({ id, name }) => {
  const details = await getArtistDataFromSpotify(id);
  const imageUrl = details?.images?.[0]?.url || CDN_DEFAULT_ARTIST_IMAGE;
  const imageFields = toImageFields(
    await uploadImageVariantsFromSource(imageUrl, "artists"),
  );
  try {
    return await Artist.create({
      name,
      coverAccentHex: await extractCoverAccentHexFromUrl(imageUrl),
      ...imageFields,
    });
  } catch (error) {
    await deleteImageVariants(imageFields).catch(() => {});
    throw error;
  }
};

/** Artist name -> its lookup in flight. Album requests and the ingest worker run
 * in one process, so this keeps them from creating a new artist twice. */
const inFlight = new Map();

/**
 * The artist stays even if the album that brought it fails: another album may
 * already use it. So callers must not roll back its images.
 * @param {{ id: string, name: string }} spotifyArtist
 */
export const findOrCreateArtistFromSpotify = (
  spotifyArtist,
  create = createArtist,
) => {
  const { name } = spotifyArtist;
  let promise = inFlight.get(name);
  if (!promise) {
    promise = (async () =>
      (await Artist.findOne({ name })) ?? (await create(spotifyArtist)))().finally(
      () => inFlight.delete(name),
    );
    inFlight.set(name, promise);
  }
  return promise;
};
