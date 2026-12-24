import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { updatePlaylistApi } from '@moodify/shared/api/playlists';
import { queryKeys } from '@moodify/shared/queryKeys';
import type { Playlist } from '@moodify/shared/types';
import { Button } from '@/components/Button';
import { Cover } from '@/components/Cover';
import { LoadingState, MessageState } from '@/components/States';
import { FormScrollView, useModalTopInset } from '@/components/FormScrollView';
import { TextField } from '@/components/TextField';
import { usePlaylist } from '@/hooks/queries';
import { DEFAULT_PLAYLIST_IMAGES } from '@/lib/cdn';
import { pickImageUrl } from '@/lib/images';
import { refreshPlaylistLists } from '@/lib/playlists';
import { queryClient } from '@/lib/queryClient';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';
import { Glass, LIQUID_GLASS, glassStyles } from '@/components/Glass';

const COVER = 200;
const isDefaultCover = (url: string | undefined) =>
  !url || /default-album-cover|default_playlist_cover|default-song-cover/i.test(url);

/** Edit a playlist (web: PlaylistFormDialog). */
function Form({ playlist }: { playlist: Playlist }) {
  const top = useModalTopInset();
  const { t } = useTranslation();
  const [title, setTitle] = useState(playlist.title);
  const [description, setDescription] = useState(playlist.description ?? '');
  const [isPublic, setIsPublic] = useState(playlist.isPublic);
  const [picked, setPicked] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [removed, setRemoved] = useState(false);
  const [saving, setSaving] = useState(false);

  const currentUrl = pickImageUrl(playlist.images, 640);
  const canDelete = Boolean(picked) || (!removed && !isDefaultCover(currentUrl));

  const pickCover = async () => {
    // Editing gives a square crop and a JPEG (the server cannot read HEIC).
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (result.canceled) return;
    setPicked(result.assets[0]);
    setRemoved(false);
  };

  const save = async () => {
    setSaving(true);
    try {
      const file = picked
        ? {
            uri: picked.uri,
            name: picked.fileName ?? 'cover.jpg',
            type: picked.mimeType ?? 'image/jpeg',
          }
        : null;
      const updated = await updatePlaylistApi(
        playlist._id,
        title.trim(),
        description,
        isPublic,
        file,
        removed && !file,
      );
      queryClient.setQueryData(queryKeys.playlists.detail(playlist._id), updated);
      void refreshPlaylistLists();
      toast.show(t('pages.playlist.editDialog.saveSuccess'));
      router.back();
    } catch {
      setSaving(false);
      toast.error(t('pages.playlist.form.saveError'));
    }
  };

  return (
    <FormScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: spacing.lg + top }]}>
      <View style={styles.header}>
        <Glass interactive style={glassStyles.capsule}>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.back()}>
            <Text style={styles.cancel}>{t('mobile.cancel')}</Text>
          </Pressable>
        </Glass>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={styles.heading}>
          {t('pages.playlist.editDialog.title')}
        </Text>
        <View style={styles.balance} />
      </View>

      <Pressable
        testID="playlist-form-cover"
        accessibilityRole="button"
        accessibilityLabel={t('pages.playlist.form.editCover')}
        onPress={() => void pickCover()}
        style={styles.cover}>
        {picked ? (
          <Image source={{ uri: picked.uri }} style={styles.preview} contentFit="cover" />
        ) : (
          <Cover
            images={removed || !playlist.images?.length ? DEFAULT_PLAYLIST_IMAGES : playlist.images}
            size={COVER}
          />
        )}
      </Pressable>
      <View style={styles.coverActions}>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void pickCover()}>
          <Text style={styles.link}>{t('pages.playlist.form.changeCover')}</Text>
        </Pressable>
        {canDelete ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              setPicked(null);
              setRemoved(true);
            }}>
            <Text style={[styles.link, styles.destructive]}>
              {t('pages.playlist.form.deleteCover')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <TextField
        testID="playlist-form-title"
        label={t('pages.playlist.editDialog.fieldTitle')}
        placeholder={t('pages.playlist.form.titlePlaceholder')}
        value={title}
        onChangeText={setTitle}
      />
      <TextField
        label={t('pages.playlist.editDialog.fieldDescription')}
        placeholder={t('pages.playlist.form.descriptionPlaceholder')}
        value={description}
        onChangeText={setDescription}
        multiline
        style={styles.description}
      />
      <View style={styles.public}>
        <Text style={styles.publicLabel}>{t('pages.playlist.editDialog.fieldPublic')}</Text>
        <Switch
          testID="playlist-form-public"
          value={isPublic}
          onValueChange={setIsPublic}
          trackColor={{ true: colors.primary, false: colors.secondary }}
          thumbColor="#fff"
        />
      </View>
      <Button
        testID="playlist-form-save"
        title={t('pages.playlist.editDialog.save')}
        loading={saving}
        disabled={!title.trim()}
        onPress={() => void save()}
      />
    </FormScrollView>
  );
}

export default function PlaylistFormScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = usePlaylist(id);
  if (query.data) return <Form playlist={query.data} />;
  return (
    <View style={styles.screen}>
      {query.isPending ? (
        <LoadingState />
      ) : (
        <MessageState message={t('errors.loadingFailed')} onRetry={() => void query.refetch()} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cancel: {
    ...typography.body,
    color: colors.foreground,
    minWidth: 60,
    ...(LIQUID_GLASS && { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }),
  },
  heading: { ...typography.heading, fontSize: 17, color: colors.foreground, flex: 1, textAlign: 'center' },
  balance: { minWidth: LIQUID_GLASS ? 60 + spacing.lg * 2 : 60 },
  cover: { alignSelf: 'center' },
  preview: { width: COVER, height: COVER, borderRadius: radius.md },
  coverActions: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xl },
  link: { ...typography.label, color: colors.primary },
  destructive: { color: colors.destructive },
  description: { minHeight: 96, paddingTop: spacing.md, textAlignVertical: 'top' },
  public: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  publicLabel: { ...typography.body, color: colors.foreground },
});
