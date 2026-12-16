import type { ComponentType } from 'react';
import type { ColorValue } from 'react-native';
import {
  ArrowUp,
  AudioLines,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleMinus,
  ThumbsDown,
  CirclePlus,
  Disc3,
  Ellipsis,
  Eye,
  EyeOff,
  Gauge,
  Globe,
  GripVertical,
  House,
  LayoutGrid,
  Library,
  ListEnd,
  ListPlus,
  List,
  Lock,
  LogOut,
  MessageCircle,
  Maximize,
  Minus,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Share,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  User,
  UserCheck,
  UserPlus,
  WifiOff,
  X,
  Waves,
  SlidersVertical,
} from 'lucide-react-native';
import { colors } from '@/theme';
import { CheckedGlyph, DownloadedGlyph, DownloadGlyph, Repeat, RepeatOne, SmartShuffle } from './glyphs';

export type GlyphProps = { size: number; color: string };
export type IconName = ComponentType<GlyphProps>;

/** The web's icon set: lucide plus its own SVGs (./glyphs). */
export function Icon({
  name: Glyph,
  color = colors.foreground,
  size = 24,
}: {
  name: IconName;
  color?: ColorValue;
  size?: number;
}) {
  return <Glyph size={size} color={color as string} />;
}

/** lucide with `fill-current`, as the web draws its transport controls. */
const filled = (Glyph: ComponentType<GlyphProps & { fill?: string }>): IconName =>
  function Filled({ size, color }: GlyphProps) {
    return <Glyph size={size} color={color} fill={color} />;
  };

export const icons = {
  home: House,
  library: Library,
  play: filled(Play),
  pause: filled(Pause),
  next: filled(SkipForward),
  previous: filled(SkipBack),
  shuffle: Shuffle,
  smartShuffle: SmartShuffle,
  repeat: Repeat,
  repeatOne: RepeatOne,
  chevronDown: ChevronDown,
  queue: List,
  instrumental: AudioLines,
  speed: Gauge,
  reverb: Waves,
  equalizer: SlidersVertical,
  sparkles: Sparkles,
  dragHandle: GripVertical,
  remove: CircleMinus,
  hide: EyeOff,
  dislike: ThumbsDown,
  note: Music,
  back: ChevronLeft,
  chevronRight: ChevronRight,
  more: Ellipsis,
  share: Share,
  add: Plus,
  addCircle: CirclePlus,
  checkCircle: CheckedGlyph,
  circle: Circle,
  close: X,
  search: Search,
  grid: LayoutGrid,
  addToQueue: ListEnd,
  addToPlaylist: ListPlus,
  edit: Pencil,
  album: Disc3,
  artist: User,
  follow: UserPlus,
  following: UserCheck,
  lock: Lock,
  globe: Globe,
  expand: Maximize,
  chat: MessageCircle,
  settings: Settings,
  logout: LogOut,
  send: ArrowUp,
  sent: Check,
  read: CheckCheck,
  check: Check,
  minus: Minus,
  eye: Eye,
  download: DownloadGlyph,
  downloaded: DownloadedGlyph,
  offline: WifiOff,
  eyeOff: EyeOff,
} as const satisfies Record<string, IconName>;
