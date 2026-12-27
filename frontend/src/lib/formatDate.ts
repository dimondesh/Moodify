import { format } from "date-fns";
import { ru, uk } from "date-fns/locale";

/** "Sep 27, 2026" in English, "27 сент. 2026" in Russian and Ukrainian. */
export function formatDate(date: string | number | Date, language: string): string {
  const locale = language === "ru" ? ru : language === "uk" ? uk : null;
  return locale
    ? format(new Date(date), "d MMM yyyy", { locale })
    : format(new Date(date), "MMM d, yyyy");
}
