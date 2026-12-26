export const LANGS = ["en", "ru", "uk"] as const;
export type Lang = (typeof LANGS)[number];

export const LANG_NAMES: Record<Lang, string> = {
  en: "English",
  ru: "Русский",
  uk: "Українська",
};

/** English has no prefix. */
export const langPath = (lang: Lang) => (lang === "en" ? "/" : `/${lang}/`);

interface Block {
  title: string;
  text: string;
}

export interface Texts {
  description: string;
  headline: string;
  lead: string;
  openBrowser: string;
  signIn: string;
  downloadMac: string;
  downloadAndroid: string;
  otherPlatforms: string;
  voice: Block & { label: string };
  automix: Block;
  mixes: Block;
  devices: Block;
  also: string[];
  downloadTitle: string;
  soon: string;
  download: string;
  version: string;
  megabytes: string;
  mac: { note: string; helpTitle: string; help: string[] };
  android: { note: string; helpTitle: string; help: string[] };
  iphone: { note: string; helpTitle: string; help: string[] };
  web: { name: string; note: string };
  language: string;
  motion: { pause: string; play: string };
}

export const TEXTS: Record<Lang, Texts> = {
  en: {
    description:
      "A music player that takes the voice out of a song, mixes tracks on the beat and builds mixes by sound. For Mac, Android and the browser.",
    headline: "A player that hears the music",
    lead: "It takes the voice out of a song, mixes tracks on the beat and finds music that sounds alike.",
    openBrowser: "Open in browser",
    signIn: "Log in",
    downloadMac: "Download for Mac",
    downloadAndroid: "Download for Android",
    otherPlatforms: "Download",
    voice: {
      title: "Turn the voice off",
      text: "One button leaves only the music of a song. It works with any track.",
      label: "Voice",
    },
    automix: {
      title: "No gaps between songs",
      text: "AutoMix matches the tempo and brings the next track in on the beat. If two tracks don't fit, one fades into the other. Turn it on in the settings of the Mac and Android apps.",
    },
    mixes: {
      title: "Mixes by sound",
      text: "Moodify listens to the recordings themselves and puts together what sounds alike, not just what shares a genre.",
    },
    devices: {
      title: "Start on the phone, go on at the computer",
      text: "Pick a device from the list and the song goes on from the same place.",
    },
    also: [
      "Lyrics in time with the song",
      "equalizer",
      "reverb",
      "speed",
      "music without a connection",
      "chat with friends",
      "your song in Discord",
    ],
    downloadTitle: "Download",
    soon: "Coming soon",
    download: "Download",
    version: "Version",
    megabytes: "MB",
    mac: {
      note: "For Macs with Apple silicon, M1 and later. Updates itself.",
      helpTitle: "macOS blocks the first launch",
      help: [
        "Drag Moodify to Applications and open it. Close the warning.",
        "Open System Settings, then Privacy & Security.",
        "Scroll down and press Open Anyway next to Moodify. You only do this once.",
      ],
    },
    android: {
      note: "An APK file. The app tells you when there is a new version.",
      helpTitle: "How to install an APK",
      help: ["Open the downloaded file.", "If Android asks, allow your browser to install apps.", "Press Install."],
    },
    iphone: {
      note: "No download needed: add the web player to your Home Screen.",
      helpTitle: "How to add it",
      help: [
        "Open open.moodify-music.com in Safari.",
        "Press Share, then Add to Home Screen.",
        "Start Moodify from its icon, like any other app.",
      ],
    },
    web: {
      name: "Browser",
      note: "Nothing to install, always the latest version.",
    },
    language: "Language",
    motion: { pause: "Stop the animation", play: "Play the animation" },
  },
  ru: {
    description:
      "Музыкальный плеер, который убирает голос из песни, сводит треки в такт и собирает миксы по звучанию. Для Mac, Android и браузера.",
    headline: "Плеер, который слышит музыку",
    lead: "Он убирает голос из песни, сводит треки в такт и находит музыку, похожую по звучанию.",
    openBrowser: "Открыть в браузере",
    signIn: "Войти",
    downloadMac: "Скачать для Mac",
    downloadAndroid: "Скачать для Android",
    otherPlatforms: "Скачать",
    voice: {
      title: "Выключи голос",
      text: "Одна кнопка, и от песни остаётся только музыка. Работает с любым треком.",
      label: "Голос",
    },
    automix: {
      title: "Без пауз между песнями",
      text: "AutoMix подгоняет темп и вводит следующий трек точно в долю. Если треки не сочетаются, один плавно сменяет другой. Включается в настройках приложений для Mac и Android.",
    },
    mixes: {
      title: "Миксы по звучанию",
      text: "Moodify слушает сами записи и собирает вместе то, что похоже звучит, а не просто песни одного жанра.",
    },
    devices: {
      title: "Включи на телефоне, продолжи на компьютере",
      text: "Выбери устройство в списке, и песня продолжится с того же места.",
    },
    also: [
      "Тексты в такт песне",
      "эквалайзер",
      "реверб",
      "скорость",
      "музыка без интернета",
      "чат с друзьями",
      "твоя песня в Discord",
    ],
    downloadTitle: "Скачать",
    soon: "Скоро",
    download: "Скачать",
    version: "Версия",
    megabytes: "МБ",
    mac: {
      note: "Для Mac с чипом Apple, от M1. Обновляется сам.",
      helpTitle: "macOS блокирует первый запуск",
      help: [
        "Перетащи Moodify в «Программы» и открой. Закрой предупреждение.",
        "Открой «Системные настройки», затем «Конфиденциальность и безопасность».",
        "Прокрути вниз и нажми «Всё равно открыть» рядом с Moodify. Это нужно один раз.",
      ],
    },
    android: {
      note: "Файл APK. О новой версии приложение скажет само.",
      helpTitle: "Как установить APK",
      help: [
        "Открой скачанный файл.",
        "Если Android спросит, разреши браузеру устанавливать приложения.",
        "Нажми «Установить».",
      ],
    },
    iphone: {
      note: "Скачивать ничего не нужно: добавь веб-плеер на экран «Домой».",
      helpTitle: "Как добавить",
      help: [
        "Открой open.moodify-music.com в Safari.",
        "Нажми «Поделиться», затем «На экран „Домой“».",
        "Запускай Moodify с иконки, как обычное приложение.",
      ],
    },
    web: {
      name: "Браузер",
      note: "Ничего не нужно устанавливать, версия всегда последняя.",
    },
    language: "Язык",
    motion: { pause: "Остановить анимацию", play: "Включить анимацию" },
  },
  uk: {
    description:
      "Музичний плеєр, який прибирає голос із пісні, зводить треки в такт і збирає мікси за звучанням. Для Mac, Android і браузера.",
    headline: "Плеєр, який чує музику",
    lead: "Він прибирає голос із пісні, зводить треки в такт і знаходить музику, схожу за звучанням.",
    openBrowser: "Відкрити в браузері",
    signIn: "Увійти",
    downloadMac: "Завантажити для Mac",
    downloadAndroid: "Завантажити для Android",
    otherPlatforms: "Завантажити",
    voice: {
      title: "Вимкни голос",
      text: "Одна кнопка, і від пісні залишається тільки музика. Працює з будь-яким треком.",
      label: "Голос",
    },
    automix: {
      title: "Без пауз між піснями",
      text: "AutoMix підганяє темп і вводить наступний трек точно в долю. Якщо треки не поєднуються, один плавно змінює інший. Вмикається в налаштуваннях застосунків для Mac і Android.",
    },
    mixes: {
      title: "Мікси за звучанням",
      text: "Moodify слухає самі записи й збирає разом те, що схоже звучить, а не просто пісні одного жанру.",
    },
    devices: {
      title: "Увімкни на телефоні, продовж на комп'ютері",
      text: "Вибери пристрій у списку, і пісня продовжиться з того самого місця.",
    },
    also: [
      "Тексти в такт пісні",
      "еквалайзер",
      "реверб",
      "швидкість",
      "музика без інтернету",
      "чат із друзями",
      "твоя пісня в Discord",
    ],
    downloadTitle: "Завантажити",
    soon: "Незабаром",
    download: "Завантажити",
    version: "Версія",
    megabytes: "МБ",
    mac: {
      note: "Для Mac із чипом Apple, від M1. Оновлюється сам.",
      helpTitle: "macOS блокує перший запуск",
      help: [
        "Перетягни Moodify до «Програм» і відкрий. Закрий попередження.",
        "Відкрий «Системні параметри», потім «Приватність і безпека».",
        "Прокрути вниз і натисни «Усе одно відкрити» поруч із Moodify. Це потрібно один раз.",
      ],
    },
    android: {
      note: "Файл APK. Про нову версію застосунок скаже сам.",
      helpTitle: "Як установити APK",
      help: [
        "Відкрий завантажений файл.",
        "Якщо Android запитає, дозволь браузеру встановлювати застосунки.",
        "Натисни «Установити».",
      ],
    },
    iphone: {
      note: "Завантажувати нічого не треба: додай вебплеєр на початковий екран.",
      helpTitle: "Як додати",
      help: [
        "Відкрий open.moodify-music.com у Safari.",
        "Натисни «Поширити», потім «На початковий екран».",
        "Запускай Moodify з іконки, як звичайний застосунок.",
      ],
    },
    web: {
      name: "Браузер",
      note: "Нічого не треба встановлювати, версія завжди остання.",
    },
    language: "Мова",
    motion: { pause: "Зупинити анімацію", play: "Увімкнути анімацію" },
  },
};
