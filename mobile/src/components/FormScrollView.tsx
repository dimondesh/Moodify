import type { ComponentRef, Ref } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  type ScrollViewProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const ANDROID = Platform.OS === 'android';

/**
 * Top room for a `presentation: 'modal'` screen: a sheet below the status bar on
 * iOS, but the whole screen on Android.
 */
export function useModalTopInset() {
  const { top } = useSafeAreaInsets();
  return ANDROID ? top : 0;
}

/**
 * A scroll view with text fields that stay above the keyboard. iOS insets the
 * scroll view itself; Android (edge to edge) has no such thing, so it shrinks.
 */
export function FormScrollView({
  style,
  ...rest
}: ScrollViewProps & { ref?: Ref<ComponentRef<typeof ScrollView>> }) {
  return (
    <KeyboardAvoidingView enabled={ANDROID} behavior="padding" style={[styles.fill, style]}>
      <ScrollView
        style={styles.fill}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        {...rest}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
