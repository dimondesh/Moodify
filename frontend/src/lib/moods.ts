import type { Playlist } from "@moodify/shared/types";

/** Colors of the mood hero, by the slug of the mood. White text is readable on each. */
const MOOD_COLORS: Record<string, string> = {
  calm: "#256d85",
  "good-mood": "#b4530a",
  workout: "#b3261e",
  party: "#8b21a8",
  focus: "#1c6b57",
  sad: "#35528f",
  romance: "#a92760",
  "night-drive": "#322a96",
  sleep: "#453a75",
  anger: "#7a1212",
};

export type MoodMix = Playlist & { sourceKey?: string };

export const moodColor = (mix: MoodMix) =>
  MOOD_COLORS[mix.sourceKey ?? ""] ?? "#5b3fa8";

/** The mood a guest is met with: lively in the morning, a night drive at night. */
export const pickMoodForHour = (
  mixes: MoodMix[],
  hour: number,
): MoodMix | undefined => {
  const slug =
    hour < 5 || hour >= 22
      ? "night-drive"
      : hour < 12
        ? "good-mood"
        : hour < 17
          ? "focus"
          : "party";
  return mixes.find((mix) => mix.sourceKey === slug) ?? mixes[0];
};
