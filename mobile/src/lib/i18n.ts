import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { getLocales } from 'expo-localization';
import {
  FALLBACK_LANGUAGE,
  i18nResources,
  isSupportedLanguage,
  type SupportedLanguage,
} from '@moodify/shared/i18n';

function deviceLanguage(): SupportedLanguage {
  for (const locale of getLocales()) {
    if (isSupportedLanguage(locale.languageCode)) return locale.languageCode;
  }
  return FALLBACK_LANGUAGE;
}

const i18n = createInstance();

void i18n.use(initReactI18next).init({
  resources: i18nResources,
  lng: deviceLanguage(),
  fallbackLng: FALLBACK_LANGUAGE,
  interpolation: { escapeValue: false },
  // Resources are bundled: initialise synchronously so the first render is translated.
  initAsync: false,
});

/** The account's language (set on the web or later in settings) wins over the device's. */
export function applyUserLanguage(language: string | null | undefined): void {
  if (isSupportedLanguage(language) && i18n.language !== language) {
    void i18n.changeLanguage(language);
  }
}

/** `t` for @moodify/shared helpers (i18next's own signature does not fit their type). */
export const translate = (key: string, options?: Record<string, unknown>): string =>
  String(i18n.t(key, { ...options }));

export default i18n;
