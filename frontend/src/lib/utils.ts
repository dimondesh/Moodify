import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export {
  normalizeAlbumKind,
  getArtistNames,
  formatDuration,
  formatPlaylistTotalDuration,
  type AlbumKind,
} from "@moodify/shared/lib/format";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
