import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  getDisplayTitle,
  getSubtitle,
  isPlaylistCoverOverlayItem,
  isValidDisplayItem,
} from '@moodify/shared/lib/entityDisplay';
import type { DisplayItem } from '@moodify/shared/types';
import { translate } from '@/lib/i18n';
import { useArtists } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES, DEFAULT_USER_IMAGES } from '@/lib/cdn';
import { openAlbum, openArtist } from '@/lib/navigation';
import { playPlaylist } from '@/lib/play';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';
import { MediaCard } from './MediaCard';

const CARD = 144;

/** Titled horizontal row of mixed entities (web: HorizontalSection). */
export function EntityCarousel({ title, items }: { title: string; items: DisplayItem[] }) {
  const { t, i18n } = useTranslation();
  const { data: artists = [] } = useArtists();
  const valid = items.filter(isValidDisplayItem);
  if (valid.length === 0) return null;

  const open = (item: DisplayItem, name: string) => {
    switch (item.itemType) {
      case 'song':
        if (item.albumId) openAlbum(item.albumId);
        break;
      case 'album':
        openAlbum(item._id);
        break;
      case 'artist':
        openArtist(item._id);
        break;
      case 'playlist':
        void playPlaylist(item._id, name, item.type);
        break;
      case 'user':
        toast.show(t('mobile.comingSoon'));
        break;
    }
  };

  const images = (item: DisplayItem) => {
    if (item.images?.length) return item.images;
    if (item.itemType === 'artist') return DEFAULT_ARTIST_IMAGES;
    if (item.itemType === 'user') return DEFAULT_USER_IMAGES;
    return item.images;
  };

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <FlatList
        horizontal
        data={valid}
        keyExtractor={(item) => `${item.itemType}-${item._id}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const name = getDisplayTitle(item, i18n.language, translate);
          return (
            <MediaCard
              testID={`card-${item.itemType}-${item._id}`}
              size={CARD}
              title={name}
              subtitle={getSubtitle(item, translate, artists)}
              images={images(item)}
              round={item.itemType === 'artist' || item.itemType === 'user'}
              titleOnCover={isPlaylistCoverOverlayItem(item)}
              onPress={() => open(item, name)}
            />
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.xl },
  title: {
    ...typography.heading,
    color: colors.foreground,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  list: { paddingHorizontal: spacing.lg, gap: spacing.md },
});
