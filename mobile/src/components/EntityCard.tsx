import { useTranslation } from 'react-i18next';
import {
  getDisplayTitle,
  getSubtitle,
  isPlaylistCoverOverlayItem,
} from '@moodify/shared/lib/entityDisplay';
import type { Artist, DisplayItem } from '@moodify/shared/types';
import { entityImages, isRoundEntity, openEntity } from '@/lib/entityCard';
import { useTranslate } from '@/hooks/useTranslate';
import { MediaCard } from './MediaCard';

export function EntityCard({
  item,
  size,
  artists,
}: {
  item: DisplayItem;
  size: number;
  /** Resolves the bare artist ids some items carry. */
  artists: Artist[];
}) {
  const { i18n } = useTranslation();
  const translate = useTranslate();
  return (
    <MediaCard
      testID={`card-${item.itemType}-${item._id}`}
      size={size}
      title={getDisplayTitle(item, i18n.language, translate)}
      subtitle={getSubtitle(item, translate, artists)}
      images={entityImages(item)}
      round={isRoundEntity(item)}
      titleOnCover={isPlaylistCoverOverlayItem(item)}
      onPress={() => openEntity(item)}
    />
  );
}
