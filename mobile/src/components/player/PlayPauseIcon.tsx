import { ActivityIndicator } from 'react-native';
import { Icon, icons } from '@/components/Icon';
import { usePlaybackStatus } from '@/player/usePlaybackStatus';
import { usePlayerStore } from '@/player/usePlayerStore';

/** Inside the white play button; a spinner while the track waits for the network (a tap still pauses). */
export function PlayPauseIcon({ size }: { size: number }) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const waiting = usePlaybackStatus((s) => s.waiting);
  if (isPlaying && waiting) return <ActivityIndicator color="#000" />;
  return <Icon name={isPlaying ? icons.pause : icons.play} color="#000" size={size} />;
}
