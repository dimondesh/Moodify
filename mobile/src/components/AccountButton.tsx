import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/stores/useAuthStore';
import { selectUnreadTotal, useChatStore } from '@/stores/useChatStore';
import { openDrawer } from '@/stores/useDrawerStore';
import { colors } from '@/theme';
import { Avatar } from './Avatar';

/** Avatar in a tab's title row; opens the account menu (web: MobileHeader). */
export function AccountButton() {
  const { t } = useTranslation();
  const images = useAuthStore((s) => s.user?.images);
  const hasUnread = useChatStore((s) => selectUnreadTotal(s) > 0);
  return (
    <Pressable
      testID="account-button"
      accessibilityRole="button"
      accessibilityLabel={t('mobile.account')}
      hitSlop={8}
      onPress={openDrawer}
      style={({ pressed }) => pressed && styles.pressed}>
      <Avatar images={images} size={34} />
      {hasUnread ? <View style={styles.badge} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.6 },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.background,
    backgroundColor: colors.primary,
  },
});
