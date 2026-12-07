import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Cover } from '@/components/Cover';
import { Icon, icons, type IconName } from '@/components/Icon';
import { openAlbum, openArtist, shareEntity } from '@/lib/navigation';
import { removeSongFromPlaylist } from '@/lib/playlists';
import { artistNames } from '@/player/format';
import { useSongLike } from '@/player/hooks';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useSongSheetStore } from '@/stores/useSongSheetStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

function Item({
  icon,
  label,
  onPress,
  active,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  active?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
      <Icon name={icon} size={22} color={active ? colors.primary : colors.mutedForeground} />
      <Text numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Song actions sheet (web: SongOptionsDrawerContent). */
export default function SongOptionsSheet() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const song = useSongSheetStore((s) => s.song);
  const playlistId = useSongSheetStore((s) => s.playlistId);
  const { isLiked, toggle } = useSongLike(song?._id);
  const [pickArtist, setPickArtist] = useState(false);

  useEffect(() => {
    if (!song && router.canGoBack()) router.back();
  }, [song]);
  if (!song) return null;

  const artists = song.artist ?? [];

  const addToQueue = () => {
    const result = usePlayerStore.getState().addToQueueNext(song);
    toast.show(
      t(
        result === 'already-playing'
          ? 'player.alreadyPlaying'
          : result === 'already-in-queue'
            ? 'player.alreadyInQueue'
            : 'player.addedToQueue',
      ),
    );
    router.back();
  };

  const confirmRemove = (fromPlaylist: string) => {
    Alert.alert(
      t('pages.playlist.removeSongDialog.title'),
      t('pages.playlist.removeSongDialog.description'),
      [
        { text: t('pages.playlist.removeSongDialog.cancel'), style: 'cancel' },
        {
          text: t('pages.playlist.removeSongDialog.remove'),
          style: 'destructive',
          onPress: () => {
            router.back();
            void removeSongFromPlaylist(fromPlaylist, song._id);
          },
        },
      ],
    );
  };

  return (
    <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.sm }]}>
      <View style={styles.header}>
        <Cover images={song.images} size={48} rounded={radius.sm} />
        <View style={styles.headerText}>
          <Text numberOfLines={1} style={styles.title}>
            {song.title}
          </Text>
          <Text numberOfLines={1} style={styles.subtitle}>
            {artistNames(song)}
          </Text>
        </View>
      </View>

      {pickArtist ? (
        <>
          <Item icon={icons.back} label={t('albumPage.options.goToArtist')} onPress={() => setPickArtist(false)} />
          {artists.map((artist) => (
            <Item
              key={artist._id}
              icon={icons.artist}
              label={artist.name}
              onPress={() => openArtist(artist._id, { fromModal: true })}
            />
          ))}
        </>
      ) : (
        <>
          <Item testID="option-queue" icon={icons.addToQueue} label={t('player.addToQueue')} onPress={addToQueue} />
          <Item
            testID="option-playlist"
            icon={icons.addToPlaylist}
            label={t('player.addToPlaylist')}
            onPress={() => router.replace('/add-to-playlist')}
          />
          {playlistId ? (
            <Item
              testID="option-remove"
              icon={icons.remove}
              label={t('common.removeFromPlaylist')}
              onPress={() => confirmRemove(playlistId)}
            />
          ) : null}
          <Item
            testID="option-like"
            icon={isLiked ? icons.heartFill : icons.heart}
            active={isLiked}
            label={t(isLiked ? 'player.unlike' : 'player.saveToLibrary')}
            onPress={() => {
              toggle();
              router.back();
            }}
          />
          {song.albumId ? (
            <Item
              testID="option-album"
              icon={icons.album}
              label={t('albumPage.options.goToAlbum')}
              onPress={() => openAlbum(song.albumId!, { fromModal: true })}
            />
          ) : null}
          {artists.length > 0 ? (
            <Item
              testID="option-artist"
              icon={icons.artist}
              label={t('albumPage.options.goToArtist')}
              onPress={() =>
                artists.length === 1
                  ? openArtist(artists[0]._id, { fromModal: true })
                  : setPickArtist(true)
              }
            />
          ) : null}
          <Item
            testID="option-share"
            icon={icons.share}
            label={t('albumPage.options.share')}
            onPress={() => shareEntity('song', song._id, { replace: true })}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // No flex: the sheet sizes itself to the content.
  sheet: { paddingTop: spacing.xl, paddingHorizontal: spacing.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingBottom: spacing.md,
    marginBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  headerText: { flex: 1, minWidth: 0 },
  title: { ...typography.body, fontWeight: '700', color: colors.foreground },
  subtitle: { ...typography.caption, color: colors.mutedForeground },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  label: { ...typography.body, color: colors.foreground, flex: 1 },
  pressed: { opacity: 0.6 },
});
