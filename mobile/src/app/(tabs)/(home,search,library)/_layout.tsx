import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PUSH_ANIMATION } from '@/lib/transitions';
import { colors } from '@/theme';

/** One stack per tab over the same album/artist routes; each starts at its tab screen. */
export const unstable_settings = {
  anchor: 'index',
  search: { anchor: 'search' },
  library: { anchor: 'library' },
};

export default function TabStackLayout() {
  // Its own provider: inside a tab the bottom inset includes the floating tab
  // bar and mini player (useTabBarInset).
  return (
    <SafeAreaProvider>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: PUSH_ANIMATION,
        }}
      />
    </SafeAreaProvider>
  );
}
