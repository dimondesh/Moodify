import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { FALLBACK_LANGUAGE, i18nResources } from "@moodify/shared/i18n";

i18n.use(initReactI18next).init({
  resources: i18nResources,
  fallbackLng: FALLBACK_LANGUAGE,
  debug: process.env.NODE_ENV === "development",
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
