/** The grammatical form a count takes: "one" / "few" / "many" (English has no "few"). */
export function pluralForm(count: number, language: string): "one" | "few" | "many" {
  if (language === "en") return count === 1 ? "one" : "many";
  if (count % 10 === 1 && count % 100 !== 11) return "one";
  const few =
    count % 10 >= 2 &&
    count % 10 <= 4 &&
    (count % 100 < 12 || count % 100 > 14);
  return few ? "few" : "many";
}

/** Which of the `listen` / `listens` / `listensMany` strings goes with a count. */
export function listensKey(count: number, language: string): string {
  return {
    one: "pages.profile.listen",
    few: "pages.profile.listens",
    many: "pages.profile.listensMany",
  }[pluralForm(count, language)];
}

/** Key of the word that follows a count, under `counts` in the locales. */
export function countKey(
  noun: "tracks" | "followers" | "following" | "playlists",
  count: number,
  language: string,
): string {
  return `counts.${noun}.${pluralForm(count, language)}`;
}
