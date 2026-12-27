import { releases } from "@/lib/site";

export const LANGS = ["en", "ru", "uk"] as const;
export type Lang = (typeof LANGS)[number];

export const LANG_NAMES: Record<Lang, string> = {
  en: "English",
  ru: "Русский",
  uk: "Українська",
};

export const LANG_LOCALES: Record<Lang, string> = { en: "en_US", ru: "ru_RU", uk: "uk_UA" };

export const PAGES = ["home", "faq"] as const;
export type Page = (typeof PAGES)[number];

/** English has no prefix. */
export const pagePath = (lang: Lang, page: Page = "home") =>
  (lang === "en" ? "/" : `/${lang}/`) + (page === "home" ? "" : `${page}/`);

/** Paths of a page in every language, for search engines. */
export const languagesOf = (page: Page) => ({
  ...Object.fromEntries(LANGS.map((lang) => [lang, pagePath(lang, page)])),
  "x-default": pagePath("en", page),
});

/** Every page as the parts of its path, and back. */
export const ALL_PATHS = LANGS.flatMap((lang) =>
  PAGES.map((page) => ({ lang: pagePath(lang, page).split("/").filter(Boolean) })),
);

export const readPath = (parts: string[] = []): { lang: Lang; page: Page } => ({
  lang: LANGS.find((lang) => lang === parts[0]) ?? "en",
  page: parts.at(-1) === "faq" ? "faq" : "home",
});

interface Block {
  title: string;
  text: string;
}

export interface Texts {
  /** Of the page, in search results and on the browser's tab. */
  title: string;
  description: string;
  headline: string;
  lead: string;
  openBrowser: string;
  signIn: string;
  downloadMac: string;
  downloadWindows: string;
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
  windows: { note: string; helpTitle: string; help: string[] };
  android: { note: string; helpTitle: string; help: string[] };
  iphone: {
    note: string;
    helpTitle: string;
    help: string[];
    /** Shown once there is an IPA to download. */
    ipa: { note: string; download: string; helpTitle: string; help: string[] };
  };
  web: { name: string; note: string };
  language: string;
  motion: { pause: string; play: string };
}

/** The apps with AutoMix. */
export const APPS: Record<Lang, string> = releases.windows
  ? { en: "Mac, Windows and Android", ru: "Mac, Windows и Android", uk: "Mac, Windows і Android" }
  : { en: "Mac and Android", ru: "Mac и Android", uk: "Mac і Android" };

export const TEXTS: Record<Lang, Texts> = {
  en: {
    title: "Moodify: Music that sounds like you",
    description:
      "A music streaming service that hears what you love in a song and finds more music with the same feeling. Press play and listen for free.",
    headline: "Music that sounds like you",
    lead: "Streaming that finds music by how it sounds, mixes tracks on the beat and turns off the voice in a song with one button.",
    openBrowser: "Open in browser",
    signIn: "Log in",
    downloadMac: "Download for Mac",
    downloadWindows: "Download for Windows",
    downloadAndroid: "Download for Android",
    otherPlatforms: "Download",
    voice: {
      title: "Turn the voice off",
      text: "One button removes the vocals and leaves the instrumental. The lyrics move in time with the song, so it's karaoke too.",
      label: "Voice",
    },
    automix: {
      title: "No gaps between songs",
      text: `AutoMix matches the tempo and brings the next track in on the beat. If two tracks don't fit, one fades into the other. Turn it on in the settings of the ${APPS.en} apps.`,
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
      "Discord integration",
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
    windows: {
      note: "For Windows 10 and 11, 64-bit. Updates itself.",
      helpTitle: "Windows blocks the installer",
      help: [
        "Open the downloaded file. If the browser asks whether to keep it, keep it.",
        "In the blue window, press More info.",
        "Press Run anyway. You only do this once.",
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
      ipa: {
        note: "Add the web player to your Home Screen. If you want the full app, install the IPA with AltStore.",
        download: "Download IPA",
        helpTitle: "How to install the app",
        help: [
          "On a Mac or Windows PC, get AltServer from altstore.io and use it to put AltStore on your iPhone.",
          "If the iPhone asks, turn on Developer Mode and trust your Apple ID in Settings.",
          "In AltStore, add the source https://moodify-music.com/altstore.json and install Moodify.",
          "A free Apple ID signs apps for 7 days. Keep AltServer running on the same Wi-Fi so AltStore can renew it.",
        ],
      },
    },
    web: {
      name: "Browser",
      note: "Nothing to install, always the latest version.",
    },
    language: "Language",
    motion: { pause: "Stop the animation", play: "Play the animation" },
  },
  ru: {
    title: "Moodify: музыка, которая звучит как ты",
    description:
      "Музыкальный стриминг, который слышит, за что ты любишь песню, и находит другие с тем же чувством. Включай и слушай бесплатно.",
    headline: "Музыка, которая звучит как ты",
    lead: "Стриминг, который подбирает музыку по звучанию, сводит треки в такт и одной кнопкой выключает голос в песне.",
    openBrowser: "Открыть в браузере",
    signIn: "Войти",
    downloadMac: "Скачать для Mac",
    downloadWindows: "Скачать для Windows",
    downloadAndroid: "Скачать для Android",
    otherPlatforms: "Скачать",
    voice: {
      title: "Выключи голос",
      text: "Одна кнопка убирает голос из песни и оставляет минусовку. Текст идёт в такт, так что это ещё и караоке.",
      label: "Голос",
    },
    automix: {
      title: "Без пауз между песнями",
      text: `AutoMix подгоняет темп и вводит следующий трек точно в долю. Если треки не сочетаются, один плавно сменяет другой. Включается в настройках приложений для ${APPS.ru}.`,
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
      "интеграция с Discord",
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
    windows: {
      note: "Для Windows 10 и 11, 64-бит. Обновляется сам.",
      helpTitle: "Windows блокирует установку",
      help: [
        "Открой скачанный файл. Если браузер спросит, сохранять ли его, согласись.",
        "В синем окне нажми «Подробнее».",
        "Нажми «Выполнить в любом случае». Это нужно один раз.",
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
      ipa: {
        note: "Добавь веб-плеер на экран «Домой». Нужно полноценное приложение — поставь IPA через AltStore.",
        download: "Скачать IPA",
        helpTitle: "Как установить приложение",
        help: [
          "На Mac или Windows скачай AltServer с altstore.io и через него установи AltStore на айфон.",
          "Если айфон попросит, включи режим разработчика и доверь своему Apple ID в настройках.",
          "В AltStore добавь источник https://moodify-music.com/altstore.json и установи Moodify.",
          "С бесплатным Apple ID подпись действует 7 дней. Держи AltServer запущенным в той же Wi-Fi сети, чтобы AltStore её продлевал.",
        ],
      },
    },
    web: {
      name: "Браузер",
      note: "Ничего не нужно устанавливать, версия всегда последняя.",
    },
    language: "Язык",
    motion: { pause: "Остановить анимацию", play: "Включить анимацию" },
  },
  uk: {
    title: "Moodify: музика, яка звучить як ти",
    description:
      "Музичний стримінг, який чує, за що ти любиш пісню, і знаходить інші з тим самим відчуттям. Вмикай і слухай безкоштовно.",
    headline: "Музика, яка звучить як ти",
    lead: "Стримінг, який добирає музику за звучанням, зводить треки в такт і однією кнопкою вимикає голос у пісні.",
    openBrowser: "Відкрити в браузері",
    signIn: "Увійти",
    downloadMac: "Завантажити для Mac",
    downloadWindows: "Завантажити для Windows",
    downloadAndroid: "Завантажити для Android",
    otherPlatforms: "Завантажити",
    voice: {
      title: "Вимкни голос",
      text: "Одна кнопка прибирає голос із пісні й залишає мінусовку. Текст іде в такт, тож це ще й караоке.",
      label: "Голос",
    },
    automix: {
      title: "Без пауз між піснями",
      text: `AutoMix підганяє темп і вводить наступний трек точно в долю. Якщо треки не поєднуються, один плавно змінює інший. Вмикається в налаштуваннях застосунків для ${APPS.uk}.`,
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
      "інтеграція з Discord",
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
    windows: {
      note: "Для Windows 10 і 11, 64-біт. Оновлюється сам.",
      helpTitle: "Windows блокує встановлення",
      help: [
        "Відкрий завантажений файл. Якщо браузер запитає, чи зберігати його, погодься.",
        "У синьому вікні натисни «Докладніше».",
        "Натисни «Усе одно запустити». Це потрібно один раз.",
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
      ipa: {
        note: "Додай вебплеєр на початковий екран. Потрібен повноцінний застосунок — постав IPA через AltStore.",
        download: "Завантажити IPA",
        helpTitle: "Як установити застосунок",
        help: [
          "На Mac або Windows завантаж AltServer з altstore.io і через нього встанови AltStore на айфон.",
          "Якщо айфон попросить, увімкни режим розробника й довір своєму Apple ID в налаштуваннях.",
          "В AltStore додай джерело https://moodify-music.com/altstore.json і встанови Moodify.",
          "З безкоштовним Apple ID підпис діє 7 днів. Тримай AltServer запущеним у тій самій Wi-Fi мережі, щоб AltStore його подовжував.",
        ],
      },
    },
    web: {
      name: "Браузер",
      note: "Нічого не треба встановлювати, версія завжди остання.",
    },
    language: "Мова",
    motion: { pause: "Зупинити анімацію", play: "Увімкнути анімацію" },
  },
};
