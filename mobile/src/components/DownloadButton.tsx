import { useEffect } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import type { ItemType } from '@/offline/db';
import {
  cancelDownload,
  downloadItem,
  removeDownload,
  useOfflineStore,
} from '@/offline/useOfflineStore';
import { toast } from '@/stores/useToastStore';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors } from '@/theme';
import { Icon, icons } from './Icon';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const RING = { cx: 12, cy: 12, r: 10, fill: 'none' } as const;
const LENGTH = 2 * Math.PI * RING.r;

/** The web's ring: a spinning arc until progress arrives, then a gliding one; stop square inside. */
function ProgressRing({ progress, active }: { progress: number; active: boolean }) {
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.set(withTiming(progress, { duration: 280 }));
  }, [progress, shown]);
  const arc = useAnimatedProps(() => ({ strokeDashoffset: LENGTH * (1 - shown.get() / 100) }));
  const reducedMotion = useReducedMotion();
  const spinning = active && progress === 0;

  return (
    <View style={styles.ring}>
      <Svg width={32} height={32} viewBox="0 0 24 24" style={styles.fromTop}>
        <Circle {...RING} stroke="rgba(255,255,255,0.15)" strokeWidth={2} />
        <AnimatedCircle
          {...RING}
          // Grey while the queue waits (offline, cellular).
          stroke={active ? colors.primary : colors.mutedForeground}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeDasharray={LENGTH}
          animatedProps={arc}
        />
      </Svg>
      {spinning ? (
        <Animated.View style={[StyleSheet.absoluteFill, !reducedMotion && styles.spin]}>
          <Svg width={32} height={32} viewBox="0 0 24 24">
            <Circle
              {...RING}
              stroke={colors.primary}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeDasharray={[LENGTH * 0.18, LENGTH * 0.82]}
            />
          </Svg>
        </Animated.View>
      ) : null}
      <View style={styles.stop} />
    </View>
  );
}

/**
 * Download / progress (tap cancels) / downloaded (tap removes), as on the web.
 * Removing asks first: a stray tap would cost the whole download.
 */
export function DownloadButton({
  itemId,
  itemType,
  title,
}: {
  itemId: string;
  itemType: ItemType;
  title: string;
}) {
  const { t } = useTranslation();
  const downloaded = useOfflineStore((s) => s.downloadedItemIds.has(itemId));
  const job = useOfflineStore((s) => s.jobs[itemId]);
  const itemTitle = { itemTitle: title };

  const label = t(
    job ? 'tooltips.cancelDownload' : downloaded ? 'tooltips.removeFromDownloads' : 'tooltips.download',
    itemTitle,
  );

  const press = () => {
    if (job) {
      cancelDownload(itemId);
      toast.show(t('toasts.downloadCancelled', itemTitle));
    } else if (downloaded) {
      Alert.alert(t('tooltips.removeFromDownloads', itemTitle), undefined, [
        { text: t('mobile.cancel'), style: 'cancel' },
        {
          text: t('mobile.remove'),
          style: 'destructive',
          onPress: () => {
            removeDownload(itemId);
            toast.show(t('toasts.itemRemovedFromDownloads', itemTitle));
          },
        },
      ]);
    } else {
      downloadItem(itemId, itemType, title);
    }
  };

  return (
    <Pressable
      testID="collection-download"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: downloaded, busy: Boolean(job) }}
      hitSlop={6}
      onPress={press}
      style={({ pressed }) => [styles.button, pressed && styles.dimmed]}>
      {job ? (
        <ProgressRing progress={job.progress} active={job.active} />
      ) : (
        <Icon
          name={downloaded ? icons.downloaded : icons.download}
          size={32}
          color={downloaded ? '#805AD5' : colors.foreground}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: 0.5 },
  ring: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  fromTop: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
  spin: {
    animationName: { from: { transform: [{ rotate: '0deg' }] }, to: { transform: [{ rotate: '360deg' }] } },
    animationDuration: 900,
    animationIterationCount: 'infinite',
    animationTimingFunction: 'linear',
  },
  stop: { width: 10, height: 10, borderRadius: 2, backgroundColor: colors.foreground },
});
