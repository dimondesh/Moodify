import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { fetchSharedContent } from '@moodify/shared/api/chat';
import { getPlaylistDisplayTitle } from '@moodify/shared/lib/entityDisplay';
import { getArtistNames } from '@moodify/shared/lib/format';
import type { Album, Playlist, Song } from '@moodify/shared/types';
import { useAlbumInLibrary, usePlaylistInLibrary } from '@/hooks/queries';
import { useTranslate } from '@/hooks/useTranslate';
import { openAlbum, openPlaylist, type ShareType } from '@/lib/navigation';
import { useSongLike } from '@/player/hooks';
import { usePlayerStore } from '@/player/usePlayerStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';
import { Icon, icons, type IconName } from './Icon';

type Entity = Song | Album | Playlist;

function Action({
  icon,
  label,
  active,
  onPress,
}: {
  icon: IconName;
  label: string;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.action, active && styles.actionActive, pressed && styles.pressed]}>
      <Icon name={icon} size={16} />
      <Text numberOfLines={1} style={styles.actionText}>
        {label}
      </Text>
    </Pressable>
  );
}

function SongSave({ id }: { id: string }) {
  const { t } = useTranslation();
  const { isLiked, toggle } = useSongLike(id);
  return (
    <Action
      icon={isLiked ? icons.heartFill : icons.heart}
      label={t(isLiked ? 'common.added' : 'common.add')}
      active={isLiked}
      onPress={toggle}
    />
  );
}

function AlbumSave({ id }: { id: string }) {
  const { t } = useTranslation();
  const { inLibrary, toggle } = useAlbumInLibrary(id);
  return (
    <Action
      icon={inLibrary ? icons.check : icons.add}
      label={t(inLibrary ? 'common.added' : 'common.add')}
      active={inLibrary}
      onPress={toggle}
    />
  );
}

function PlaylistSave({ id }: { id: string }) {
  const { t } = useTranslation();
  const { inLibrary, toggle } = usePlaylistInLibrary(id);
  return (
    <Action
      icon={inLibrary ? icons.check : icons.add}
      label={t(inLibrary ? 'common.added' : 'common.add')}
      active={inLibrary}
      onPress={toggle}
    />
  );
}

/** A song, album or playlist sent in chat (web: SharedContentMessage). */
export function SharedContentCard({ type, id }: { type: ShareType; id: string }) {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const query = useQuery({
    queryKey: ['share', type, id],
    queryFn: () => fetchSharedContent(type, id),
  });
  const entity: Entity | undefined = query.data;

  if (!entity) {
    return (
      <View style={styles.card}>
        <Text style={styles.subtitle}>
          {query.isPending ? '…' : t('common.contentNotAvailable')}
        </Text>
      </View>
    );
  }

  const playlist = type === 'playlist' ? (entity as Playlist) : null;
  const title = playlist ? getPlaylistDisplayTitle(playlist, i18n.language, translate) : entity.title;

  let subtitle: string;
  if (playlist) {
    const artists = new Map(playlist.songs?.flatMap((s) => s.artist).map((a) => [a._id, a.name]));
    const names = [...artists.values()].slice(0, 2).join(', ');
    subtitle = !names
      ? t('sidebar.subtitle.playlist')
      : artists.size > 2
        ? `${names} ${t('common.andMore')}`
        : names;
  } else {
    subtitle = getArtistNames((entity as Song | Album).artist);
  }

  const open = () => {
    if (type === 'playlist') openPlaylist(entity._id, { fromModal: true });
    else if (type === 'album') openAlbum(entity._id, { fromModal: true });
    else if ((entity as Song).albumId) openAlbum((entity as Song).albumId!, { fromModal: true });
  };

  const play = () => {
    const store = usePlayerStore.getState();
    if (type === 'song') {
      void store.playAlbum([entity as Song], 0);
      return;
    }
    const songs = (entity as Album | Playlist).songs;
    if (!songs?.length) {
      toast.error(t('common.noSongsToPlay'));
      return;
    }
    void store.playAlbum(songs, 0, { type, entityId: entity._id, entityTitle: title });
  };

  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" onPress={open} style={styles.head}>
        <Cover images={entity.images} size={56} rounded={radius.sm} />
        <View style={styles.text}>
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          <Text numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </Text>
        </View>
      </Pressable>
      <View style={styles.actions}>
        {type === 'song' ? (
          <SongSave id={entity._id} />
        ) : type === 'album' ? (
          <AlbumSave id={entity._id} />
        ) : (
          <PlaylistSave id={entity._id} />
        )}
        <Action icon={icons.play} label={t('common.play')} onPress={play} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 260,
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.xl,
    backgroundColor: colors.card,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...typography.label, color: colors.foreground },
  subtitle: { ...typography.caption, color: colors.mutedForeground },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: {
    flex: 1,
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.lg,
    backgroundColor: colors.secondary,
  },
  actionActive: { backgroundColor: colors.primary },
  actionText: { ...typography.label, fontSize: 13, color: colors.foreground },
  pressed: { opacity: 0.6 },
});
