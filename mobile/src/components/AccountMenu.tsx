import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { FriendsActivity } from '@/components/FriendsActivity';
import { Icon, icons, type IconName } from '@/components/Icon';
import { openUser } from '@/lib/navigation';
import { useAuthStore } from '@/stores/useAuthStore';
import { selectUnreadTotal, useChatStore } from '@/stores/useChatStore';
import { closeDrawer } from '@/stores/useDrawerStore';
import { colors, spacing, typography } from '@/theme';

/** The pages live in the tab stacks: slide back while the page comes in. */
function go(href: Href) {
  closeDrawer();
  router.push(href);
}

function Item({
  icon,
  label,
  onPress,
  badge = 0,
  destructive,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  badge?: number;
  destructive?: boolean;
  testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
      <Icon name={icon} size={22} color={destructive ? colors.destructive : colors.mutedForeground} />
      <Text numberOfLines={1} style={[styles.label, destructive && styles.destructive]}>
        {label}
      </Text>
      <Badge count={badge} />
    </Pressable>
  );
}

/** Content of the account drawer (web: the user sheet in MobileHeader). */
export function AccountMenu() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const unread = useChatStore(selectUnreadTotal);

  const openProfile = () => {
    if (!user) return;
    closeDrawer();
    openUser(user.id);
  };

  return (
    <View
      style={[
        styles.menu,
        { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg },
      ]}>
      <Pressable
        testID="menu-header"
        accessibilityRole="button"
        onPress={openProfile}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}>
        <Avatar images={user?.images} size={56} />
        <View style={styles.titles}>
          <Text numberOfLines={2} style={styles.name}>
            {user?.fullName}
          </Text>
          <Text style={styles.hint}>{t('mobile.viewProfile')}</Text>
        </View>
      </Pressable>
      <Item
        testID="menu-chat"
        icon={icons.chat}
        label={t('sidebar.messages')}
        badge={unread}
        onPress={() => go('/chat')}
      />
      <Item
        testID="menu-requests"
        icon={icons.addToPlaylist}
        label={t('topbar.addAlbum')}
        onPress={() => go('/requests')}
      />
      <Item
        testID="menu-settings"
        icon={icons.settings}
        label={t('topbar.settings')}
        onPress={() => go('/settings')}
      />
      <FriendsActivity />
      <Item
        testID="menu-logout"
        icon={icons.logout}
        label={t('topbar.logout')}
        destructive
        onPress={() => void useAuthStore.getState().logout()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  menu: { flex: 1, paddingHorizontal: spacing.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingBottom: spacing.md,
    marginBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  titles: { flex: 1, gap: 2 },
  name: { ...typography.heading, fontSize: 18, color: colors.foreground },
  hint: { ...typography.caption, color: colors.mutedForeground },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  label: { ...typography.body, color: colors.foreground, flex: 1 },
  destructive: { color: colors.destructive },
  pressed: { opacity: 0.6 },
});
