import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';
import { colors } from '@/theme';

export type IconName = SymbolViewProps['name'];

/** SF Symbols on iOS, Material Symbols on Android. */
export function Icon({
  name,
  color = colors.foreground,
  size = 24,
}: {
  name: IconName;
  color?: ColorValue;
  size?: number;
}) {
  return <SymbolView name={name} tintColor={color} size={size} />;
}

/** Player icons used in more than one place. */
export const icons = {
  play: { ios: 'play.fill', android: 'play_arrow' },
  pause: { ios: 'pause.fill', android: 'pause' },
  next: { ios: 'forward.fill', android: 'skip_next' },
  previous: { ios: 'backward.fill', android: 'skip_previous' },
  shuffle: { ios: 'shuffle', android: 'shuffle' },
  repeat: { ios: 'repeat', android: 'repeat' },
  repeatOne: { ios: 'repeat.1', android: 'repeat_one' },
  heart: { ios: 'heart', android: 'favorite_border' },
  heartFill: { ios: 'heart.fill', android: 'favorite' },
  chevronDown: { ios: 'chevron.down', android: 'keyboard_arrow_down' },
  queue: { ios: 'list.bullet', android: 'queue_music' },
  instrumental: { ios: 'waveform', android: 'graphic_eq' },
  speed: { ios: 'gauge.with.dots.needle.67percent', android: 'speed' },
  sparkles: { ios: 'sparkles', android: 'auto_awesome' },
  dragHandle: { ios: 'line.3.horizontal', android: 'drag_handle' },
  remove: { ios: 'minus.circle', android: 'remove_circle_outline' },
  note: { ios: 'music.note', android: 'music_note' },
} as const satisfies Record<string, IconName>;
