import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { fetchSharedContent } from '@moodify/shared/api/chat';
import { getPlaylistDisplayTitle } from '@moodify/shared/lib/entityDisplay';
import { getArtistNames } from '@moodify/shared/lib/format';
import type { Album, Playlist, Song } from '@moodify/shared/types';
import { useTranslate } from '@/hooks/useTranslate';
import type { ShareType } from '@/lib/navigation';

/** A shared song, album or playlist with its title and subtitle lines. */
export function useSharedEntity(type: ShareType, id: string) {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const query = useQuery({
    queryKey: ['share', type, id],
    queryFn: () => fetchSharedContent(type, id),
  });
  const entity: Song | Album | Playlist | undefined = query.data;
  const isPending = query.isPending;
  if (!entity) return { entity, isPending, title: '', subtitle: '' };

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
  return { entity, isPending, title, subtitle };
}
