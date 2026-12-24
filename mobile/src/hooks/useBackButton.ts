import { useEffect, useEffectEvent } from 'react';
import { BackHandler } from 'react-native';
import { useIsFocused } from 'expo-router';

/** Android's back button runs `onBack` instead of leaving the screen while `active`. */
export function useBackButton(active: boolean, onBack: () => void) {
  const focused = useIsFocused();
  const run = useEffectEvent(onBack);
  useEffect(() => {
    if (!active || !focused) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      run();
      return true;
    });
    return () => back.remove();
  }, [active, focused]);
}
