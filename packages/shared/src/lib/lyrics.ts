/** LRC lyrics parsing, shared by the web LyricsPage and the mobile lyrics screen. */
export interface LyricLine {
  time: number;
  text: string;
}

/** Timed, non-empty lines in playback order. */
export const parseLrc = (lrcContent: string): LyricLine[] => {
  if (!lrcContent) return [];
  const parsed: LyricLine[] = [];
  for (const line of lrcContent.split("\n")) {
    const match = line.match(/\[(\d{2}):(\d{2})\.(\d{2,3})\]/);
    if (!match) continue;
    const time =
      parseInt(match[1], 10) * 60 +
      parseInt(match[2], 10) +
      parseInt(match[3].padEnd(3, "0"), 10) / 1000;
    const text = line.replace(/\[.*?\]/g, "").trim();
    if (text) parsed.push({ time, text });
  }
  return parsed.sort((a, b) => a.time - b.time);
};

/** The line being sung at `time`, or -1 before the first one. */
export function activeLyricIndex(lines: LyricLine[], time: number): number {
  let index = -1;
  while (index + 1 < lines.length && time >= lines[index + 1].time) index++;
  return index;
}
