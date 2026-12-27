import type { ReactNode } from "react";
import { Pause, Play } from "lucide-react";
import Equalizer from "@/components/ui/equalizer";
import { cn } from "@/lib/utils";

/**
 * What a track row shows for playback: the equalizer while it plays, else
 * `children` (the row number). Hovering the row, which has to be a `group`,
 * swaps either for the icon of what a click does.
 */
const TrackPlayIndicator = ({
  playing,
  iconClassName,
  children,
}: {
  /** This track is the current one and it plays. */
  playing: boolean;
  iconClassName?: string;
  children?: ReactNode;
}) => {
  const Icon = playing ? Pause : Play;
  return (
    <>
      <span className="group-hover:hidden">
        {playing ? <Equalizer /> : children}
      </span>
      <Icon
        className={cn(
          "hidden size-4 fill-current text-zinc-400 group-hover:block",
          iconClassName,
        )}
      />
    </>
  );
};

export default TrackPlayIndicator;
