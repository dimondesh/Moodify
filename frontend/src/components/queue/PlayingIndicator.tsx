import EqualizerTitle from "@/components/ui/equalizer-title";
import { usePlayerStore } from "@/stores/usePlayerStore";

/** Before the title of the current song while it plays. */
export function PlayingIndicator() {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  if (!isPlaying) return null;
  return (
    <span className="mr-1.5 inline-block">
      <EqualizerTitle />
    </span>
  );
}
