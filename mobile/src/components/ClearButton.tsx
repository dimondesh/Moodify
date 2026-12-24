import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { colors } from '@/theme';
import { icons } from './Icon';
import { IconButton } from './IconButton';

/** A text input's "x": iOS draws its own (`clearButtonMode`). */
export function ClearButton({ value, onClear }: { value: string; onClear: () => void }) {
  const { t } = useTranslation();
  if (Platform.OS === 'ios' || !value) return null;
  return (
    <IconButton
      icon={icons.close}
      size={14}
      color={colors.mutedForeground}
      label={t('mobile.clearSearch')}
      onPress={onClear}
    />
  );
}
