import { useWindowDimensions } from 'react-native';
import { Cover } from '@/components/Cover';
import { radius } from '@/theme';
import { TrackCarousel } from './TrackCarousel';

/** The player's cover, swiped to change the track. */
export function CoverCarousel({ size, canNext }: { size: number; canNext: boolean }) {
  // A screen apart: only the current cover shows at rest.
  const { width } = useWindowDimensions();
  return (
    <TrackCarousel
      testID="player-cover"
      step={width}
      canNext={canNext}
      style={{ alignSelf: 'center', width, height: size }}
      renderItem={(song) => <Cover images={song.images} size={size} rounded={radius.lg} />}
    />
  );
}
