import enTranslations from "./locales/en/translation.json";
import ruTranslations from "./locales/ru/translation.json";
import ukTranslations from "./locales/uk/translation.json";

export const SUPPORTED_LANGUAGES = ["en", "ru", "uk"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];
export const FALLBACK_LANGUAGE: SupportedLanguage = "en";

/** i18next `resources`: every locale under the default `translation` namespace. */
export const i18nResources = {
  en: { translation: enTranslations },
  ru: { translation: ruTranslations },
  uk: { translation: ukTranslations },
};

export function isSupportedLanguage(
  value: string | null | undefined,
): value is SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value ?? "");
}
