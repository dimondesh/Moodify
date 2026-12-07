import { Stack } from 'expo-router';
import { colors } from '@/theme';

/** One stack per tab over the same album/artist routes; each starts at its tab screen. */
export const unstable_settings = {
  anchor: 'index',
  search: { anchor: 'search' },
  library: { anchor: 'library' },
};

export default function TabStackLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
  );
}
