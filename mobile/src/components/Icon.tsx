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
  back: { ios: 'chevron.left', android: 'arrow_back' },
  chevronRight: { ios: 'chevron.right', android: 'chevron_right' },
  more: { ios: 'ellipsis', android: 'more_horiz' },
  share: { ios: 'square.and.arrow.up', android: 'share' },
  add: { ios: 'plus', android: 'add' },
  addCircle: { ios: 'plus.circle', android: 'add_circle_outline' },
  checkCircle: { ios: 'checkmark.circle.fill', android: 'check_circle' },
  circle: { ios: 'circle', android: 'radio_button_unchecked' },
  close: { ios: 'xmark', android: 'close' },
  search: { ios: 'magnifyingglass', android: 'search' },
  grid: { ios: 'square.grid.2x2', android: 'grid_view' },
  addToQueue: { ios: 'text.line.last.and.arrowtriangle.forward', android: 'queue' },
  addToPlaylist: { ios: 'text.badge.plus', android: 'playlist_add' },
  album: { ios: 'opticaldisc', android: 'album' },
  artist: { ios: 'person', android: 'person' },
  lock: { ios: 'lock.fill', android: 'lock' },
  globe: { ios: 'globe', android: 'public' },
  lyrics: { ios: 'quote.bubble', android: 'lyrics' },
  chat: { ios: 'bubble.left.and.bubble.right', android: 'chat' },
  friends: { ios: 'person.2', android: 'group' },
  settings: { ios: 'gearshape', android: 'settings' },
  logout: { ios: 'rectangle.portrait.and.arrow.right', android: 'logout' },
  send: { ios: 'arrow.up', android: 'send' },
  sent: { ios: 'checkmark', android: 'check' },
  read: { ios: 'checkmark.circle', android: 'done_all' },
  check: { ios: 'checkmark', android: 'check' },
  minus: { ios: 'minus', android: 'remove' },
  eye: { ios: 'eye', android: 'visibility' },
  download: { ios: 'arrow.down.circle', android: 'download_for_offline' },
  downloaded: { ios: 'arrow.down.circle.fill', android: 'download_done' },
  offline: { ios: 'wifi.slash', android: 'wifi_off' },
  eyeOff: { ios: 'eye.slash', android: 'visibility_off' },
} as const satisfies Record<string, IconName>;
