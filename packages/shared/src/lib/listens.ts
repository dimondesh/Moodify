/** Which of the `listen` / `listens` / `listensMany` strings goes with a count. */
export function listensKey(count: number, language: string): string {
  const one =
    language === "en" ? count === 1 : count % 10 === 1 && count % 100 !== 11;
  if (one) return "pages.profile.listen";
  const few =
    count % 10 >= 2 &&
    count % 10 <= 4 &&
    (count % 100 < 12 || count % 100 > 14);
  return few ? "pages.profile.listens" : "pages.profile.listensMany";
}
