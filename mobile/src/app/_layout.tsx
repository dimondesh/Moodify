import '@/lib/setup';
import { useEffect } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { SplashScreen, Stack, ThemeProvider, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, navigationTheme } from '@/theme';

void SplashScreen.preventAutoHideAsync();

/** Metro started with EXPO_PUBLIC_SPIKE_CMD=1: open the spike for scripts/spike-cmd.mjs. */
const OPEN_SPIKE = __DEV__ && process.env.EXPO_PUBLIC_SPIKE_CMD === '1';

export default function RootLayout() {
  const status = useAuthStore((s) => s.status);

  useEffect(() => {
    void useAuthStore.getState().hydrate();
  }, []);

  useEffect(() => {
    if (status === 'loading') return;
    SplashScreen.hide();
    if (OPEN_SPIKE) router.push('/dev/spike');
  }, [status]);

  // Keep the splash up until we know whether a session exists.
  if (status === 'loading') return null;

  const signedIn = status === 'signedIn';
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style="light" />
        <Stack
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(tabs)" />
          </Stack.Protected>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="login" />
          </Stack.Protected>
          <Stack.Protected guard={__DEV__}>
            <Stack.Screen
              name="dev/spike"
              options={{ headerShown: true, title: 'Audio spike', headerBackTitle: 'Back' }}
            />
          </Stack.Protected>
        </Stack>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
