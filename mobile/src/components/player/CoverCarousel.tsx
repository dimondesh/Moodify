import { useWindowDimensions } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import type { BlendFrame } from '@moodify/shared/player/blend';
import { Cover } from '@/components/Cover';
import { radius } from '@/theme';
import { TrackCarousel } from './TrackCarousel';

/** The player's cover, swiped to change the track. */
export function CoverCarousel({
  size,
  canNext,
  blend,
}: {
  size: number;
  canNext: boolean;
  /** AutoMix: the next cover comes out from behind the current one instead of sliding in. */
  blend?: SharedValue<BlendFrame | null>;
}) {
  // A screen apart: only the current cover shows at rest.
  const { width } = useWindowDimensions();
  return (
    <TrackCarousel
      testID="player-cover"
      step={width}
      canNext={canNext}
      blend={blend}
      itemWidth={size}
      style={{ alignSelf: 'center', width, height: size }}
      renderItem={(song) => <Cover images={song.images} size={size} rounded={radius.lg} />}
    />
  );
}
