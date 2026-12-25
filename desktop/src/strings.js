/** Texts of the menus and of the app's own pages; the page has its own. */
import { app } from "electron";

const STRINGS = {
  en: {
    settings: "Settings…",
    playback: "Playback",
    play: "Play",
    pause: "Pause",
    next: "Next",
    previous: "Previous",
    like: "Like",
    unlike: "Remove from Liked",
    nothing: "Nothing is playing",
    signedIn: "Done. You can go back to Moodify.",
    signInFailed: "Sign-in failed. Try again from the app.",
    unreachable: "Can't reach Moodify",
    unreachableHint: "Check the connection. The app opens as soon as there is one.",
  },
  ru: {
    settings: "Настройки…",
    playback: "Воспроизведение",
    play: "Слушать",
    pause: "Пауза",
    next: "Следующий трек",
    previous: "Предыдущий трек",
    like: "Нравится",
    unlike: "Убрать из любимых",
    nothing: "Ничего не играет",
    signedIn: "Готово. Можно вернуться в Moodify.",
    signInFailed: "Войти не удалось. Попробуйте ещё раз из приложения.",
    unreachable: "Moodify недоступен",
    unreachableHint: "Проверьте соединение. Приложение откроется, как только оно появится.",
  },
  uk: {
    settings: "Налаштування…",
    playback: "Відтворення",
    play: "Слухати",
    pause: "Пауза",
    next: "Наступний трек",
    previous: "Попередній трек",
    like: "Подобається",
    unlike: "Прибрати з улюблених",
    nothing: "Нічого не грає",
    signedIn: "Готово. Можна повернутися в Moodify.",
    signInFailed: "Увійти не вдалося. Спробуйте ще раз із застосунку.",
    unreachable: "Moodify недоступний",
    unreachableHint: "Перевірте з'єднання. Застосунок відкриється, щойно воно з'явиться.",
  },
};

/** `language`: the page's; before it has loaded, the system's. */
export function strings(language) {
  const code = (language || app.getLocale()).slice(0, 2);
  return STRINGS[code] ?? STRINGS.en;
}
