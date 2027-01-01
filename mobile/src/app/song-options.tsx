import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { icons } from '@/components/Icon';
import { Sheet, SheetHeader, SheetItem, sheetStyles } from '@/components/Sheet';
import { openAlbum, openArtist, openRadio, shareEntity } from '@/lib/navigation';
import { removeSongFromPlaylist } from '@/lib/playlists';
import { giveTrackFeedback } from '@/lib/trackFeedback';
import { artistNames } from '@/player/format';
import { useSongLike } from '@/player/hooks';
import { useJamStore } from '@/player/useJamStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useSongSheetStore } from '@/stores/useSongSheetStore';
import { toast } from '@/stores/useToastStore';

/** Song actions sheet (web: SongOptionsDrawerContent). */
export default function SongOptionsSheet() {
  const { t } = useTranslation();
  const song = useSongSheetStore((s) => s.song);
  const playlistId = useSongSheetStore((s) => s.playlistId);
  const mixId = useSongSheetStore((s) => s.mixId);
  const fromPlayer = useSongSheetStore((s) => s.fromPlayer);
  const jamMembers = useJamStore((s) => s.session?.members.length);
  const { isLiked, toggle } = useSongLike(song?._id, { notify: true });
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
    <Sheet>
      <SheetHeader images={song.images} title={song.title} subtitle={artistNames(song)} />
      <View style={sheetStyles.body}>
      {pickArtist ? (
        <>
          <SheetItem icon={icons.back} label={t('albumPage.options.goToArtist')} onPress={() => setPickArtist(false)} />
          {artists.map((artist) => (
            <SheetItem
              key={artist._id}
              icon={icons.artist}
              label={artist.name}
              onPress={() => openArtist(artist._id, { fromModal: true })}
            />
          ))}
        </>
      ) : (
        <>
          <SheetItem testID="option-queue" icon={icons.addToQueue} label={t('player.addToQueue')} onPress={addToQueue} />
          <SheetItem
            testID="option-playlist"
            icon={icons.addToPlaylist}
            label={t('player.addToPlaylist')}
            onPress={() => router.replace('/add-to-playlist')}
          />
          {playlistId ? (
            <SheetItem
              testID="option-remove"
              icon={icons.remove}
              label={t('common.removeFromPlaylist')}
              onPress={() => confirmRemove(playlistId)}
            />
          ) : null}
          <SheetItem
            testID="option-like"
            icon={isLiked ? icons.checkCircle : icons.addCircle}
            active={isLiked}
            label={t(isLiked ? 'player.unlike' : 'player.saveToLibrary')}
            onPress={() => {
              toggle();
              router.back();
            }}
          />
          {mixId ? (
            <SheetItem
              testID="option-hide"
              icon={icons.hide}
              label={t('songFeedback.hide')}
              onPress={() => {
                router.back();
                void giveTrackFeedback(song._id, { kind: 'hide', playlistId: mixId });
              }}
            />
          ) : null}
          {mixId && !isLiked ? (
            <SheetItem
              testID="option-dislike"
              icon={icons.dislike}
              label={t('songFeedback.dislike')}
              onPress={() => {
                router.back();
                void giveTrackFeedback(song._id, { kind: 'dislike' });
              }}
            />
          ) : null}
          <SheetItem
            testID="option-radio"
            icon={icons.radio}
            label={t('radio.song')}
            onPress={() => openRadio('song', song._id, { fromModal: true })}
          />
          {song.albumId ? (
            <SheetItem
              testID="option-album"
              icon={icons.album}
              label={t('albumPage.options.goToAlbum')}
              onPress={() => openAlbum(song.albumId!, { fromModal: true })}
            />
          ) : null}
          {artists.length > 0 ? (
            <SheetItem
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
          <SheetItem
            testID="option-share"
            icon={icons.share}
            label={t('albumPage.options.share')}
            onPress={() => shareEntity('song', song._id, { replace: true })}
          />
          {fromPlayer ? (
            <SheetItem
              testID="option-jam"
              icon={icons.jam}
              active={Boolean(jamMembers)}
              label={
                jamMembers
                  ? `${t('jam.title')} · ${t('jam.members', { count: jamMembers })}`
                  : t('jam.start')
              }
              onPress={() => router.replace('/jam')}
            />
          ) : null}
        </>
      )}
      </View>
    </Sheet>
  );
}
