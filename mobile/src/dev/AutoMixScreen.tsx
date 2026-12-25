/**
 * Dev builds only: listen to the AutoMix blend of any two songs of the current
 * queue (phase 7b). Pick A, then B; the plan shows below (or why it can't mix);
 * "Listen" plays A from 10 s before its exit point into B.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import type { Song } from '@moodify/shared/types';
import { pairSeed, planAutoMix, type AutoMixPlan, type AutoMixRefusal } from '@moodify/shared/player/automix';
import { getSongMix } from '@/player/mixCache';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, spacing, typography } from '@/theme';
import { runAutoMixDemo } from './automixAutotest';

export default function AutoMixScreen() {
  const current = usePlayerStore((s) => s.currentSong);
  const queue = usePlayerStore((s) => s.queue);
  const songs = useMemo(
    () => [...new Map([current, ...queue].filter((s): s is Song => Boolean(s)).map((s) => [s._id, s])).values()].slice(0, 40),
    [current, queue],
  );
  const [a, setA] = useState<Song | null>(null);
  const [b, setB] = useState<Song | null>(null);
  const [result, setResult] = useState<{ key: string; plan: AutoMixPlan | AutoMixRefusal } | null>(null);
  const key = a && b ? `${a._id}>${b._id}` : null;
  const plan = result && result.key === key ? result.plan : null;

  useEffect(() => {
    if (!a || !b || !key) return;
    let live = true;
    void Promise.all([getSongMix(a._id), getSongMix(b._id)]).then(([ma, mb]) => {
      if (live) setResult({ key, plan: planAutoMix(ma, mb, pairSeed(a._id, b._id)) });
    });
    return () => {
      live = false;
    };
  }, [a, b, key]);

  const pick = (song: Song) => {
    if (!a || (a && b)) {
      setA(song);
      setB(null);
    } else if (song._id !== a._id) {
      setB(song);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.hint}>Tap A, then B (songs of the current queue).</Text>
      {songs.map((s) => {
        const tag = s._id === a?._id ? 'A' : s._id === b?._id ? 'B' : '';
        return (
          <Pressable key={s._id} onPress={() => pick(s)} style={[styles.row, tag ? styles.picked : null]}>
            <Text style={styles.tag}>{tag}</Text>
            <Text style={styles.title} numberOfLines={1}>
              {s.title}
            </Text>
          </Pressable>
        );
      })}
      {plan ? (
        <Text testID="automix-plan" style={styles.plan}>
          {plan.kind === 'automix'
            ? (plan.beatmatch ? '' : `no tempo match (${plan.why ?? 'cut'}): `) +
              `exit ${plan.exitAt.toFixed(1)}s → ${plan.endAt.toFixed(1)}s, ${plan.bars} bars (${plan.key}, out ${plan.fadeOut} / in ${plan.fadeIn}), ` +
              `B from ${plan.inFrom.toFixed(1)}s, drop ${plan.dropAt.toFixed(1)}s (A +${plan.swapAt.toFixed(1)}s), B ×${plan.rate.toFixed(3)} → ×${plan.meetRate.toFixed(3)}, A 1 → ×${plan.tailRate.toFixed(3)}`
            : `no AutoMix: ${plan.reason} (crossfade setting instead)`}
        </Text>
      ) : null}
      {a && b && plan?.kind === 'automix' ? (
        <Pressable testID="automix-listen" style={styles.button} onPress={() => void runAutoMixDemo('screen', `${a._id},${b._id}`)}>
          <Text style={styles.buttonText}>Listen</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxl },
  hint: { ...typography.caption, color: colors.mutedForeground },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderRadius: 8 },
  picked: { backgroundColor: colors.primaryTint },
  tag: { ...typography.label, color: colors.primary, width: 16 },
  title: { ...typography.body, color: colors.foreground, flex: 1 },
  plan: { ...typography.caption, color: colors.foreground, marginTop: spacing.md },
  button: { backgroundColor: colors.primary, padding: spacing.md, borderRadius: 8, alignItems: 'center' },
  buttonText: { ...typography.label, color: colors.primaryForeground },
});
