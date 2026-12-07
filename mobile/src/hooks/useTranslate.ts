import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * `t` for @moodify/shared helpers inside components. Its identity follows the
 * language: a module-level function would let the React Compiler keep strings
 * computed in the previous one.
 */
export function useTranslate() {
  const { t } = useTranslation();
  return useCallback(
    (key: string, options?: Record<string, unknown>): string => String(t(key, { ...options })),
    [t],
  );
}
