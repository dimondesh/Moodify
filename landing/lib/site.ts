import releasesJson from "../public/releases.json";

export const SITE = "https://moodify-music.com";
export const PLAYER = "https://open.moodify-music.com";

export interface Release {
  version: string;
  /** What a person downloads: the .dmg, the .exe, the .apk or the .ipa. */
  url: string;
  size: number;
}

export const releases = releasesJson as {
  mac: Release | null;
  windows?: Release | null;
  android: Release | null;
  ios?: Release | null;
};

export const megabytes = (bytes: number) => Math.round(bytes / 1e6);
