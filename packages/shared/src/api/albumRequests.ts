import { isAxiosError } from "axios";
import type { ImageVariant } from "../types";
import { http } from "./platform";

export type AlbumRequestStatus = "processing" | "success" | "failed";

export interface AlbumRequest {
  _id: string;
  status: AlbumRequestStatus;
  title: string | null;
  artistName: string | null;
  images: ImageVariant[];
  /** How far a processing album is, 0-100; null while it waits in the queue. */
  percent: number | null;
  /** Why it failed: tracks that could not be found. */
  missingTracks: string[];
  /** Set once the album can be opened. */
  albumId: string | null;
  spotifyUrl: string;
  createdAt: string;
}

/** Translation key and values for a failed createAlbumRequest(). */
export function albumRequestErrorText(error: unknown): {
  keys: string[];
  minutes: number;
} {
  const data = isAxiosError(error) ? error.response?.data : null;
  return {
    keys: [
      `albumRequests.errors.${data?.code ?? "generic"}`,
      "albumRequests.errors.generic",
    ],
    minutes: Math.ceil((data?.retryAfterSeconds ?? 60) / 60),
  };
}

export async function fetchAlbumRequests(): Promise<AlbumRequest[]> {
  const res = await http().get("/album-requests");
  return res.data;
}

/** Whether albums can be added now: the admin can turn it off, and it turns off
 * by itself when a service it depends on stops working. */
export async function fetchAlbumRequestsOpen(): Promise<boolean> {
  const res = await http().get("/album-requests/status");
  return res.data.open;
}

/** `existing` is set when the album is already in the catalog: such a request
 * is not added to the list. */
export async function createAlbumRequest(
  link: string,
): Promise<{ existing?: { albumId: string; title: string } }> {
  const res = await http().post("/album-requests", { link });
  return res.data;
}

/** Take one album, or without an id every finished one, off the list. The
 * albums themselves stay. */
export async function clearAlbumRequests(id?: string): Promise<void> {
  await http().delete(id ? `/album-requests/${id}` : "/album-requests");
}
