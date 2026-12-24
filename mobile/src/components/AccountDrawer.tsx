import { useEffect, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { usePathname } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { closeDrawer, openDrawer, useDrawerStore } from '@/stores/useDrawerStore';
import { colors } from '@/theme';
import { AccountMenu } from './AccountMenu';

/** Only the tab roots: elsewhere there is no avatar and the edge is content. */
const SWIPE_PATHS = ['/', '/search', '/library'];
/** Fits the screens' side padding, so it covers no buttons. */
const EDGE = 16;
/** A swipe this fast (pt/s) decides regardless of how far it got. */
const FLING = 500;
const SPRING = { damping: 28, stiffness: 260, mass: 0.9, overshootClamping: true };

/**
 * The account menu slides in from the right and pushes the whole app left
 * (web: MainLayout's translate, plus a finger-following drag).
 */
export function AccountDrawer({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const { width: screenWidth } = useWindowDimensions();
  const width = Math.min(320, screenWidth * 0.78);
  const open = useDrawerStore((s) => s.open) && enabled;
  const pathname = usePathname();
  /** 0 closed … 1 open. */
  const progress = useSharedValue(0);
  const startedAt = useSharedValue(0);

  useEffect(() => {
    progress.set(withSpring(open ? 1 : 0, SPRING));
  }, [open, progress]);

  // Signed out or in onboarding: don't come back open.
  useEffect(() => {
    if (!enabled) closeDrawer();
  }, [enabled]);

  useEffect(() => {
    if (!open) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closeDrawer();
      return true;
    });
    return () => back.remove();
  }, [open]);

  /** The finger moves the screen; on release it goes to the nearer end. */
  const settle = (toOpen: boolean) => {
    if (toOpen) openDrawer();
    else closeDrawer();
    // Also when the state did not change.
    progress.set(withSpring(toOpen ? 1 : 0, SPRING));
  };
  const activeOffsetX: [number, number] = [-10, 10];
  const failOffsetY: [number, number] = [-15, 15];
  const onActivate = () => {
    'worklet';
    startedAt.set(progress.get());
  };
  const onUpdate = (e: { translationX: number }) => {
    'worklet';
    progress.set(Math.min(1, Math.max(0, startedAt.get() - e.translationX / width)));
  };
  const onDeactivate = (e: { velocityX: number; canceled: boolean }) => {
    'worklet';
    const flung = !e.canceled && Math.abs(e.velocityX) > FLING;
    scheduleOnRN(settle, flung ? e.velocityX < 0 : progress.get() > 0.5);
  };
  // Written out twice: the worklets plugin takes no spread here.
  const openDrag = { activeOffsetX, failOffsetY, onActivate, onUpdate, onDeactivate };
  // Only while open: on Android a detector gets touches even when its view has
  // `pointerEvents="none"`, so these would open the drawer from any screen.
  const closeDrag = { enabled: open, activeOffsetX, failOffsetY, onActivate, onUpdate, onDeactivate };
  const openSwipe = usePanGesture(openDrag);
  const closeSwipe = usePanGesture(closeDrag);
  // The menu itself drags too: one gesture object cannot serve two views.
  const menuSwipe = usePanGesture(closeDrag);

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -width * progress.get() }],
  }));
  // The menu rides on the screen's right edge: both move as one strip.
  const menuStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: width * (1 - progress.get()) }],
  }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: 0.45 * progress.get() }));

  return (
    <View style={styles.root}>
      <GestureDetector gesture={menuSwipe}>
        <Animated.View
          pointerEvents={open ? 'auto' : 'none'}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          style={[styles.menu, { width }, menuStyle]}>
          {enabled ? <AccountMenu /> : null}
        </Animated.View>
      </GestureDetector>
      <Animated.View style={[styles.content, contentStyle]}>
        <View
          style={styles.fill}
          accessibilityElementsHidden={open}
          importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}>
          {children}
        </View>
        <GestureDetector gesture={closeSwipe}>
          <Animated.View pointerEvents={open ? 'auto' : 'none'} style={[styles.dim, dimStyle]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              style={styles.fill}
              onPress={closeDrawer}
            />
          </Animated.View>
        </GestureDetector>
        {enabled && !open && SWIPE_PATHS.includes(pathname) ? (
          <GestureDetector gesture={openSwipe}>
            <View style={styles.edge} />
          </GestureDetector>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  root: { flex: 1, backgroundColor: colors.background },
  // The web's user drawer: the page color, set off by a border.
  menu: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    backgroundColor: colors.background,
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
  },
  content: { flex: 1, backgroundColor: colors.background },
  dim: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  edge: { position: 'absolute', top: 0, bottom: 0, right: 0, width: EDGE },
});
