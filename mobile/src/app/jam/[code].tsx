import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { LoadingState } from '@/components/States';
import { jam } from '@/player/connect';
import { useChatStore } from '@/stores/useChatStore';
import { colors } from '@/theme';

/** Give the connection this long before the join reports it. */
const CONNECT_WAIT_MS = 8000;

/** `moodify://jam/<code>` (web: JamPage): join and go to the app. */
export default function JoinJam() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const isConnected = useChatStore((s) => s.isConnected);
  const joining = useRef(false);

  useEffect(() => {
    const join = () => {
      if (joining.current) return;
      joining.current = true;
      void jam.join(code).finally(() => router.replace('/'));
    };
    // A moment after connecting: the device registers first.
    const timer = setTimeout(join, isConnected ? 500 : CONNECT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [code, isConnected]);

  return (
    <View style={styles.screen}>
      <LoadingState />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
});
