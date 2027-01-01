import axios from "axios";
import sharp from "sharp";
import { extractCoverAccentHexFromBuffer } from "../media/coverAccent.service.js";
import { deleteImageVariants, uploadImageVariantsFromSource } from "../media/imageVariants.service.js";

export const RADIO_COVER_FOLDER = "radio_covers";
const SIZE = 640;
const CENTRE = { d: 356, x: 320, y: 292 };
const SIDE = { d: 236, y: 306, left: 92, right: 548 };
const FALLBACK_ACCENT = "#3f3f46";

const download = async (url) => {
  const res = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 8000,
    maxContentLength: 8 * 1024 * 1024,
  });
  return Buffer.from(res.data);
};

const circle = async (buffer, { d, x, y, dim = 1 }) => ({
  input: await sharp(buffer)
    .rotate()
    .resize(d, d, { fit: "cover" })
    .modulate({ brightness: dim })
    .composite([
      { input: Buffer.from(`<svg width="${d}" height="${d}"><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2}"/></svg>`), blend: "dest-in" },
    ])
    .png()
    .toBuffer(),
  left: x - d / 2,
  top: y - d / 2,
});

/** Waves going out from the middle circle over the accent colour. */
const background = (accent) => {
  const rings = [214, 262, 318, 382, 454].map(
    (r, i) =>
      `<circle cx="${CENTRE.x}" cy="${CENTRE.y}" r="${r}" fill="none" stroke="#fff" stroke-width="3" opacity="${0.34 - i * 0.06}"/>`,
  );
  return Buffer.from(
    `<svg width="${SIZE}" height="${SIZE}"><defs><radialGradient id="g" cx="50%" cy="45%" r="75%">` +
      `<stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset="1" stop-color="#000" stop-opacity=".3"/>` +
      `</radialGradient></defs><rect width="100%" height="100%" fill="${accent}"/>` +
      `<rect width="100%" height="100%" fill="url(#g)"/>${rings.join("")}</svg>`,
  );
};

/**
 * The song or artist in the middle, up to two similar artists behind. No text on it: clients
 * print the title over the cover in their language, as on mixes.
 * @param {string} centreUrl
 * @param {string[]} sideUrls
 */
export const renderRadioCover = async (centreUrl, sideUrls) => {
  const centre = await download(centreUrl);
  const sides = (await Promise.allSettled(sideUrls.slice(0, 2).map(download)))
    .filter((r) => r.status === "fulfilled")
    .map((r) => r.value);
  const accent = (await extractCoverAccentHexFromBuffer(centre)) ?? FALLBACK_ACCENT;
  const layers = await Promise.all([
    ...sides.map((buffer, i) =>
      circle(buffer, { d: SIDE.d, y: SIDE.y, x: i ? SIDE.right : SIDE.left, dim: 0.65 }).then(clip),
    ),
    circle(centre, CENTRE),
  ]);
  const buffer = await sharp(background(accent)).composite(layers).png().toBuffer();
  return { buffer, accent };
};

/** sharp takes no layer that starts left of the canvas: cuts off what would hang out. */
const clip = async ({ input, left, top }) => {
  const { width, height } = await sharp(input).metadata();
  const from = Math.max(0, -left);
  const to = Math.min(width, SIZE - left);
  return {
    input: await sharp(input).extract({ left: from, top: 0, width: to - from, height }).png().toBuffer(),
    left: Math.max(0, left),
    top,
  };
};

/** Renders and uploads: the playlist's image fields. */
export const createRadioCover = async (centreUrl, sideUrls) => {
  const { buffer, accent } = await renderRadioCover(centreUrl, sideUrls);
  const { images, imagePublicId } = await uploadImageVariantsFromSource(buffer, RADIO_COVER_FOLDER);
  return { images, imagePublicId, coverAccentHex: accent };
};

/** Only a cover made here: without one a radio borrows the picture of its song or artist. */
export const deleteRadioCover = async (playlist) => {
  if (!playlist.imagePublicId?.startsWith(`${RADIO_COVER_FOLDER}/`)) return;
  await deleteImageVariants(playlist);
};
