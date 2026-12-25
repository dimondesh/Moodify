import type { ImageVariant } from "../types";
import { http } from "./platform";

export type AlbumRequestStatus = "processing" | "success" | "failed";

export interface AlbumRequest {
  _id: string;
  status: AlbumRequestStatus;
  title: string | null;
  artistName: string | null;
  images: ImageVariant[];
  /** Set once the album can be opened. */
  albumId: string | null;
  spotifyUrl: string;
  createdAt: string;
}

export async function fetchAlbumRequests(): Promise<AlbumRequest[]> {
  const res = await http().get("/album-requests");
  return res.data;
}

/** The status is "success" at once when the album is already in the catalog. */
export async function createAlbumRequest(
  link: string,
): Promise<Pick<AlbumRequest, "_id" | "status">> {
  const res = await http().post("/album-requests", { link });
  return res.data;
}
