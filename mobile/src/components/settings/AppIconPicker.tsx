import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import {
  getAppIconName,
  setAlternateAppIcon,
  supportsAlternateIcons,
} from 'expo-alternate-app-icons';
import { APP_ICONS, APP_ICON_LABELS, type AppIcon } from '@moodify/shared/lib/appIcon';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

/** Names from app.json (the expo-alternate-app-icons plugin). */
const NATIVE: Record<AppIcon, string | null> = {
  default: null,
  mono: 'Mono',
  'mono-inverted': 'MonoInverted',
  studio: 'Studio',
};

const IMAGES: Record<AppIcon, number> = {
  default: require('../../../assets/images/icon.png'),
  mono: require('../../../assets/images/app-icons/mono.png'),
  'mono-inverted': require('../../../assets/images/app-icons/mono-inverted.png'),
  studio: require('../../../assets/images/app-icons/studio.png'),
};

const currentIcon = (): AppIcon => {
  const name = getAppIconName();
  return APP_ICONS.find((icon) => NATIVE[icon] === name) ?? 'default';
};

/** The system keeps the choice. */
export function AppIconPicker() {
  const { t } = useTranslation();
  const [current, setCurrent] = useState(currentIcon);
  if (!supportsAlternateIcons) return null;

  const choose = async (icon: AppIcon) => {
    if (icon === current) return;
    setCurrent(icon);
    try {
      await setAlternateAppIcon(NATIVE[icon]);
    } catch (e) {
      console.warn('[app icon]', e);
      setCurrent(currentIcon());
      toast.error(t('settings.appIcon.error'));
    }
  };

  return (
    <View style={styles.container} accessibilityRole="radiogroup">
      <Text style={styles.label}>{t('settings.appIcon.title')}</Text>
      <View style={styles.icons}>
        {APP_ICONS.map((icon) => (
          <Pressable
            key={icon}
            testID={`app-icon-${icon}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: icon === current }}
            accessibilityLabel={t(APP_ICON_LABELS[icon])}
            style={styles.option}
            onPress={() => void choose(icon)}>
            <View style={[styles.frame, icon === current && styles.selected]}>
              <Image source={IMAGES[icon]} style={styles.image} />
            </View>
            <Text style={styles.name} numberOfLines={2}>
              {t(APP_ICON_LABELS[icon])}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingVertical: spacing.md, gap: spacing.md },
  label: { ...typography.body, color: colors.foreground },
  icons: { flexDirection: 'row', gap: spacing.sm },
  option: { flex: 1, alignItems: 'center', gap: spacing.xs },
  frame: { padding: 3, borderRadius: 18, borderWidth: 2, borderColor: 'transparent' },
  selected: { borderColor: colors.primary },
  image: {
    width: 56,
    height: 56,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  name: { ...typography.caption, color: colors.mutedForeground, textAlign: 'center' },
});
