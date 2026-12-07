import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, typography } from '@/theme';

/** Unread messages count. */
export function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View style={styles.badge}>
      <Text style={styles.text}>{count > 99 ? '99+' : count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { ...typography.caption, fontSize: 12, fontWeight: '700', color: colors.primaryForeground },
});
