import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { updateUserProfile } from '@moodify/shared/api/auth';
import { mapBackendUser } from '@moodify/shared/lib/authUser';
import { queryKeys } from '@moodify/shared/queryKeys';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { FormScrollView, useModalTopInset } from '@/components/FormScrollView';
import { TextField } from '@/components/TextField';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';
import { Glass, LIQUID_GLASS, glassStyles } from '@/components/Glass';

const PHOTO = 128;

/** Name and photo (web: EditProfileDialog). */
export default function EditProfileScreen() {
  const top = useModalTopInset();
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [picked, setPicked] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [saving, setSaving] = useState(false);

  const pick = async () => {
    // Editing gives a square crop and a JPEG (the server cannot read HEIC).
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (!result.canceled) setPicked(result.assets[0]);
  };

  const save = async () => {
    const { accessToken, user: current, patchUser } = useAuthStore.getState();
    if (!accessToken || !current) return;
    setSaving(true);
    try {
      const form = new FormData();
      form.append('fullName', fullName.trim());
      if (picked) {
        form.append('imageUrl', {
          uri: picked.uri,
          name: picked.fileName ?? 'avatar.jpg',
          type: picked.mimeType ?? 'image/jpeg',
        } as unknown as Blob);
      }
      const updated = mapBackendUser((await updateUserProfile(form, accessToken)).user);
      patchUser({
        fullName: updated.fullName,
        images: updated.images,
        coverAccentHex: updated.coverAccentHex,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile.data(current.id) });
      toast.show(t('mobile.profileUpdated'));
      router.back();
    } catch {
      setSaving(false);
      toast.error(t('mobile.profileUpdateFailed'));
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
          {t('pages.editProfileDialog.title')}
        </Text>
        <View style={styles.balance} />
      </View>
      <Pressable
        testID="edit-profile-photo"
        accessibilityRole="button"
        accessibilityLabel={t('pages.editProfileDialog.changePhoto')}
        onPress={() => void pick()}
        style={styles.photo}>
        {picked ? (
          <Image source={{ uri: picked.uri }} style={styles.preview} contentFit="cover" />
        ) : (
          <Avatar images={user?.images} size={PHOTO} />
        )}
        <Text style={styles.link}>{t('pages.editProfileDialog.changePhoto')}</Text>
      </Pressable>
      <TextField
        testID="edit-profile-name"
        label={t('pages.editProfileDialog.fullName')}
        value={fullName}
        onChangeText={setFullName}
      />
      <Button
        testID="edit-profile-save"
        title={t('pages.editProfileDialog.save')}
        loading={saving}
        disabled={!fullName.trim()}
        onPress={() => void save()}
      />
    </FormScrollView>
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
  photo: { alignSelf: 'center', alignItems: 'center', gap: spacing.md },
  preview: { width: PHOTO, height: PHOTO, borderRadius: PHOTO / 2 },
  link: { ...typography.label, color: colors.primary },
});
