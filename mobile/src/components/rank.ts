import type { TextStyle } from 'react-native';
import { colors, typography } from '@/theme';

/** The number column of ranked rows: a fixed width, so covers line up across lists. */
export const rankStyle: TextStyle = {
  ...typography.caption,
  width: 20,
  textAlign: 'center',
  color: colors.mutedForeground,
};
