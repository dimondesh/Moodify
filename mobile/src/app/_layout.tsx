import '@/lib/setup';
import { useEffect } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { SplashScreen, Stack, ThemeProvider, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LogBox, Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ReducedMotionConfig, ReduceMotion } from 'react-native-reanimated';
import { AccountDrawer } from '@/components/AccountDrawer';
import { Toaster } from '@/components/Toaster';
import { queryClient } from '@/lib/queryClient';
import { maybeRunPlayerAutotest } from '@/dev/playerAutotest';
import { startUpdates } from '@/lib/updates';
import { startOffline } from '@/offline/setup';
import '@/player/connect';
import { startPlayerController } from '@/player/controller';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { startChat } from '@/stores/useChatStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { MODAL_ANIMATION, PUSH_ANIMATION } from '@/lib/transitions';
import { colors, navigationTheme } from '@/theme';
import { LIQUID_GLASS } from '@/components/Glass';

void SplashScreen.preventAutoHideAsync();

// Dev-only Reanimated notices that the reduce motion setting (in-app via
// ReducedMotionConfig below, or the OS one) is on: expected, not a problem.
LogBox.ignoreLogs([
  'Reduced motion setting is overwritten',
  'Reduced motion setting is enabled on this device',
]);

/** Deep links and sheets always have the tabs underneath. */
export const unstable_settings = { anchor: '(tabs)' };

/** Metro started with EXPO_PUBLIC_SPIKE_CMD=1: open the spike for scripts/spike-cmd.mjs. */
const OPEN_SPIKE = __DEV__ && process.env.EXPO_PUBLIC_SPIKE_CMD === '1';

/** Every bottom sheet. */
const sheet = {
  presentation: 'formSheet' as const,
  sheetAllowedDetents: 'fitToContents' as const,
  sheetGrabberVisible: true,
  // Android's sheet is square without it; iOS picks its own.
  sheetCornerRadius: Platform.OS === 'android' ? 24 : undefined,
  contentStyle: { backgroundColor: LIQUID_GLASS ? 'transparent' : colors.card },
};

export default function RootLayout() {
  const status = useAuthStore((s) => s.status);
  const reduceMotion = useAudioSettingsStore((s) => s.isReduceMotionEnabled);
  const needsOnboarding = useAuthStore(
    (s) => Boolean(s.user?.requiresOnboarding) || s.isBuildingFeed,
  );

  useEffect(() => {
    void useAuthStore.getState().hydrate();
  }, []);

  // The engine follows the player store for the app's lifetime (it stops
  // playback itself on sign-out).
  useEffect(() => {
    const stop = startPlayerController();
    const stopChat = startChat();
    const stopOffline = startOffline();
    const stopUpdates = startUpdates();
    maybeRunPlayerAutotest();
    return () => {
      stopUpdates();
      stopOffline();
      stopChat();
      stop();
    };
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
    {/* The in-app setting turns Reanimated animations off; else the OS decides
        (unmounting restores it). Mounted only when on; its dev warning is ignored above. */}
    {reduceMotion ? <ReducedMotionConfig mode={ReduceMotion.Always} /> : null}
    <QueryClientProvider client={queryClient}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style="light" />
        <AccountDrawer enabled={signedIn && !needsOnboarding}>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.background },
            animation: PUSH_ANIMATION,
          }}>
          {/* New accounts pick their artists before anything else. */}
          <Stack.Protected guard={signedIn && needsOnboarding}>
            <Stack.Screen name="onboarding" />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && !needsOnboarding}>
            <Stack.Screen name="(tabs)" />
            {/* The system's slide-up modal over the whole screen (a plain modal
                is a sheet with a gap on top). The screen drags itself down. */}
            <Stack.Screen
              name="player"
              options={{
                presentation: 'transparentModal',
                animation: MODAL_ANIMATION,
                contentStyle: { backgroundColor: 'transparent' },
              }}
            />
            {/* A native sheet on iOS; on Android the screen drags itself down, as the player. */}
            <Stack.Screen
              name="queue"
              options={{
                presentation: Platform.OS === 'android' ? 'transparentModal' : 'modal',
                animation: MODAL_ANIMATION,
                contentStyle: {
                  backgroundColor: Platform.OS === 'android' ? 'transparent' : colors.background,
                },
              }}
            />
            <Stack.Screen name="song-options" options={sheet} />
            <Stack.Screen name="menu" options={sheet} />
            <Stack.Screen name="devices" options={sheet} />
            <Stack.Screen name="jam/index" options={{ ...sheet, sheetAllowedDetents: [0.7, 1] }} />
            <Stack.Screen name="jam/[code]" />
            <Stack.Screen name="playlists/join/[code]" />
            <Stack.Screen
              name="playlist-collaborators"
              options={{ ...sheet, sheetAllowedDetents: [0.7, 1] }}
            />
            {/* A list: fixed heights instead of fitting the content. */}
            <Stack.Screen
              name="add-to-playlist"
              options={{ ...sheet, sheetAllowedDetents: [0.7, 1] }}
            />
            <Stack.Screen name="playlist-form" options={{ presentation: 'modal', animation: MODAL_ANIMATION }} />
            <Stack.Screen name="playlist-add-songs" options={{ presentation: 'modal', animation: MODAL_ANIMATION }} />
            <Stack.Screen
              name="lyrics"
              options={{
                presentation: 'transparentModal',
                animation: MODAL_ANIMATION,
                contentStyle: { backgroundColor: 'transparent' },
              }}
            />
            <Stack.Screen name="track/[id]" />
            <Stack.Screen name="edit-profile" options={{ presentation: 'modal', animation: MODAL_ANIMATION }} />
            <Stack.Screen name="share" options={sheet} />
            <Stack.Screen
              name="share-lyrics"
              options={{ presentation: 'fullScreenModal', animation: MODAL_ANIMATION }}
            />
            {/* Over the tabs: the web also hides its bottom bar in a conversation. */}
            <Stack.Screen name="conversation/[userId]" />
          </Stack.Protected>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="login" />
          </Stack.Protected>
          {/* Not during onboarding or sign-in: it would be picked as the first screen. */}
          <Stack.Protected guard={__DEV__ && signedIn && !needsOnboarding}>
            <Stack.Screen
              name="dev/spike"
              options={{ headerShown: true, title: 'Audio spike', headerBackTitle: 'Back' }}
            />
            <Stack.Screen
              name="dev/automix"
              options={{ headerShown: true, title: 'AutoMix pair', headerBackTitle: 'Back' }}
            />
          </Stack.Protected>
        </Stack>
        </AccountDrawer>
        <Toaster />
      </ThemeProvider>
    </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
