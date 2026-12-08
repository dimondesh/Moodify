import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, typography } from '@/theme';
import { icons } from './Icon';
import { IconButton } from './IconButton';

/** Offset of `scrollY` after which the bar turns solid and shows the title. */
export const TOP_BAR_REVEAL = 300;

/** Floating back button over album/artist headers. */
export function CollectionTopBar({
  title,
  solid,
  action,
}: {
  title?: string;
  solid: boolean;
  /** Shown on the right once the bar is solid. */
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top }, solid && styles.solid]} pointerEvents="box-none">
      <IconButton
        testID="back"
        icon={icons.back}
        label={t('mobile.back')}
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        style={!solid && styles.circle}
      />
      <Text numberOfLines={1} style={styles.title}>
        {solid ? title : ''}
      </Text>
      <View style={styles.spacer}>{solid ? action : null}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.xs,
  },
  solid: { backgroundColor: colors.background },
  circle: { borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.35)' },
  title: { ...typography.label, fontSize: 16, color: colors.foreground, flex: 1, textAlign: 'center' },
  spacer: { width: 44, alignItems: 'center' },
});
