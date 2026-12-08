import { useEffect, useState } from 'react';

/**
 * Keeps the previous value while the next one is still loading, so the player
 * header doesn't flash its fallback between tracks.
 */
export function useHeldValue(value: string | undefined, ms = 2000) {
  const [held, setHeld] = useState(value);
  if (value && value !== held) setHeld(value);

  useEffect(() => {
    if (value || !held) return;
    const timer = setTimeout(() => setHeld(undefined), ms);
    return () => clearTimeout(timer);
  }, [value, held, ms]);

  return value || held;
}
