import { Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Icon, icons } from '@/components/Icon';
import { useSongLike } from '@/player/hooks';
import { colors } from '@/theme';

export function LikeButton({ songId, size = 26 }: { songId: string | undefined; size?: number }) {
  const { t } = useTranslation();
  const { isLiked, isPending, toggle } = useSongLike(songId);
  return (
    <Pressable
      testID="like-button"
      accessibilityRole="button"
      accessibilityLabel={t(isLiked ? 'player.unlike' : 'player.like')}
      accessibilityState={{ selected: isLiked, busy: isPending }}
      hitSlop={10}
      disabled={!songId}
      onPress={toggle}
      style={({ pressed }) => ({ opacity: pressed || isPending ? 0.6 : 1 })}>
      <Icon
        name={isLiked ? icons.heartFill : icons.heart}
        color={isLiked ? colors.primary : colors.foreground}
        size={size}
      />
    </Pressable>
  );
}
