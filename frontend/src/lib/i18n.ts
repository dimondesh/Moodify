import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import {
  FALLBACK_LANGUAGE,
  i18nResources,
  isSupportedLanguage,
  type SupportedLanguage,
} from "@moodify/shared/i18n";

const GUEST_LANGUAGE_KEY = "guest-language";

/** A guest's choice in the settings: there is no account to keep it. */
export function saveGuestLanguage(language: string) {
  localStorage.setItem(GUEST_LANGUAGE_KEY, language);
}

/** For guests. The language of an account wins over it: see AuthProvider. */
function guestLanguage(): SupportedLanguage {
  const saved = localStorage.getItem(GUEST_LANGUAGE_KEY);
  if (isSupportedLanguage(saved)) return saved;
  for (const tag of navigator.languages ?? [navigator.language]) {
    const code = tag.split("-")[0].toLowerCase();
    if (isSupportedLanguage(code)) return code;
  }
  return FALLBACK_LANGUAGE;
}

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language;
});

i18n.use(initReactI18next).init({
  resources: i18nResources,
  lng: guestLanguage(),
  fallbackLng: FALLBACK_LANGUAGE,
  debug: process.env.NODE_ENV === "development",
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
