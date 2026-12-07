import '@/lib/setup';
import { useEffect } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { SplashScreen, Stack, ThemeProvider, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Toaster } from '@/components/Toaster';
import { queryClient } from '@/lib/queryClient';
import { maybeRunPlayerAutotest } from '@/dev/playerAutotest';
import { startPlayerController } from '@/player/controller';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, navigationTheme } from '@/theme';

void SplashScreen.preventAutoHideAsync();

/** Deep links and sheets always have the tabs underneath. */
export const unstable_settings = { anchor: '(tabs)' };

/** Metro started with EXPO_PUBLIC_SPIKE_CMD=1: open the spike for scripts/spike-cmd.mjs. */
const OPEN_SPIKE = __DEV__ && process.env.EXPO_PUBLIC_SPIKE_CMD === '1';

export default function RootLayout() {
  const status = useAuthStore((s) => s.status);

  useEffect(() => {
    void useAuthStore.getState().hydrate();
  }, []);

  // The engine follows the player store for the app's lifetime (it stops
  // playback itself on sign-out).
  useEffect(() => {
    const stop = startPlayerController();
    maybeRunPlayerAutotest();
    return stop;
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
    <GestureHandlerRootView style={{ flex: 1 }}>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style="light" />
        <Stack
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(tabs)" />
            {/* The system's slide-up modal over the whole screen (a plain modal
                is a sheet with a gap on top). The screen drags itself down. */}
            <Stack.Screen
              name="player"
              options={{
                presentation: 'transparentModal',
                contentStyle: { backgroundColor: 'transparent' },
              }}
            />
            <Stack.Screen name="queue" options={{ presentation: 'modal' }} />
            <Stack.Screen
              name="song-options"
              options={{
                presentation: 'formSheet',
                sheetAllowedDetents: 'fitToContents',
                sheetGrabberVisible: true,
                contentStyle: { backgroundColor: colors.card },
              }}
            />
            <Stack.Screen name="add-to-playlist" options={{ presentation: 'modal' }} />
            <Stack.Screen name="playlist-form" options={{ presentation: 'modal' }} />
            <Stack.Screen name="playlist-add-songs" options={{ presentation: 'modal' }} />
            <Stack.Screen name="lyrics" options={{ presentation: 'modal' }} />
            <Stack.Screen name="track/[id]" />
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
        <Toaster />
      </ThemeProvider>
    </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
