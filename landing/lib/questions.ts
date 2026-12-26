import type { Lang } from "@/lib/texts";

export interface Question {
  /** The same in every language: links lead to it. */
  id: string;
  question: string;
  answer: string;
}

interface Questions {
  /** Of the page, in search results. */
  title: string;
  description: string;
  /** On the page and over the block on the first page. */
  heading: string;
  lead: string;
  /** The link from the first page. */
  all: string;
  groups: { id: string; title: string; list: Question[] }[];
}

/** The ones on the first page; the rest are on /faq/ only. */
const FIRST = ["what", "free", "vocals", "karaoke", "automix", "offline", "windows-iphone"];

export const firstQuestions = (lang: Lang) =>
  QUESTIONS[lang].groups.flatMap(({ list }) => list).filter(({ id }) => FIRST.includes(id));

export const QUESTIONS: Record<Lang, Questions> = {
  en: {
    title: "Moodify FAQ: vocal remover, karaoke, AutoMix, offline music",
    description:
      "How to remove vocals from a song, sing karaoke, listen to music offline and install Moodify on Mac, Android, iPhone and Windows. Answers about the free music player.",
    heading: "Questions",
    lead: "How the free music player Moodify works, and what to do if something doesn't.",
    all: "All questions",
    groups: [
      {
        id: "start",
        title: "Getting started",
        list: [
          {
            id: "what",
            question: "What is Moodify?",
            answer:
              "A free music player with its own catalog of songs, for Mac, Android and the browser. It can turn off the voice in a song, join tracks without gaps and make mixes of music that sounds alike.",
          },
          {
            id: "free",
            question: "Is Moodify free?",
            answer: "Yes. The music player is free on Mac, Android and in the browser, with no subscription.",
          },
          {
            id: "account",
            question: "Do I need an account?",
            answer:
              "Not to listen. You need one to turn the voice off, download music, keep a library and get mixes made for you.",
          },
          {
            id: "similar",
            question: "How does Moodify find similar music?",
            answer:
              "It analyzes the sound of the recordings and compares them with each other. Your mixes and recommendations come from what sounds close to the songs you play.",
          },
          {
            id: "missing-album",
            question: "What if an album is missing?",
            answer: "Log in, choose Add album and paste a link to it. It usually takes a few minutes to appear.",
          },
        ],
      },
      {
        id: "sound",
        title: "Music and sound",
        list: [
          {
            id: "vocals",
            question: "How do I remove vocals from a song?",
            answer:
              "Play the song and turn the voice off: the vocals go and the instrumental stays. The first time, a track may need a little while to get ready. This works with the songs in Moodify; you can't upload a file of your own.",
          },
          {
            id: "karaoke",
            question: "Can I sing karaoke?",
            answer:
              "Yes. Turn the voice off and open the lyrics: in songs with synced lyrics, the lines follow the music.",
          },
          {
            id: "automix",
            question: "What is AutoMix?",
            answer:
              "AutoMix joins songs like a DJ: it matches tempo, beats and bass at the end of one track and the start of the next. If two tracks don't fit together, it uses a crossfade. AutoMix is in the Mac and Android apps.",
          },
          {
            id: "offline",
            question: "Can I listen to music offline?",
            answer: "Yes. Download an album or a playlist, and it plays without an internet connection.",
          },
          {
            id: "equalizer",
            question: "Does it have an equalizer?",
            answer: "Yes. The settings have an equalizer, reverb, playback speed and volume normalization.",
          },
        ],
      },
      {
        id: "apps",
        title: "Apps and devices",
        list: [
          {
            id: "windows-iphone",
            question: "Is there an app for Windows or iPhone?",
            answer:
              "Not yet. On Windows, Linux, iPhone and Macs with an Intel processor, Moodify works in the browser, and you can add it to the Home Screen or the desktop like an app.",
          },
          {
            id: "mac-blocked",
            question: "Why does macOS block the first launch?",
            answer:
              "Moodify doesn't come from the App Store, so macOS asks you to confirm it once. Close the warning, open System Settings, then Privacy & Security, scroll down and press Open Anyway next to Moodify.",
          },
          {
            id: "apk",
            question: "How do I install the APK on Android?",
            answer:
              "Open the downloaded file and press Install. If Android asks, allow your browser to install apps.",
          },
          {
            id: "updates",
            question: "How does Moodify update?",
            answer:
              "The Mac app updates itself. The Android app tells you about a new version and downloads it. In the browser you always have the latest one.",
          },
          {
            id: "devices",
            question: "Can I move a song from my phone to my computer?",
            answer:
              "Yes. Open Moodify on both with the same account and pick a device from the list. The song goes on from the same place.",
          },
        ],
      },
      {
        id: "friends",
        title: "Friends and privacy",
        list: [
          {
            id: "friends-activity",
            question: "Can I see what my friends are listening to?",
            answer:
              "Yes. Follow each other, and you'll see each other's songs. There is also a chat where you can send tracks, albums and playlists.",
          },
          {
            id: "anonymous",
            question: "Can I hide what I listen to?",
            answer:
              "Yes. Turn on Anonymous Mode in the settings: friends won't see your activity, and songs won't be saved to your history.",
          },
          {
            id: "discord",
            question: "Can I show my music in Discord?",
            answer:
              "Yes. Connect Discord in the settings, and your profile shows the song you're playing, whichever device it's on.",
          },
          {
            id: "delete-account",
            question: "How do I delete my account?",
            answer:
              "In the settings, choose Delete account. It removes your profile, playlists, library and messages for good.",
          },
        ],
      },
    ],
  },
  ru: {
    title: "Вопросы о Moodify: минусовки, караоке, музыка без интернета",
    description:
      "Как убрать голос из песни, петь караоке, слушать музыку без интернета и установить Moodify на Mac, Android, iPhone и Windows. Ответы о бесплатном музыкальном плеере.",
    heading: "Вопросы",
    lead: "Как работает бесплатный музыкальный плеер Moodify и что делать, если что-то не работает.",
    all: "Все вопросы",
    groups: [
      {
        id: "start",
        title: "С чего начать",
        list: [
          {
            id: "what",
            question: "Что такое Moodify (Мудифай)?",
            answer:
              "Мудифай — это бесплатный музыкальный плеер со своим каталогом песен для Mac, Android и браузера. Он умеет выключать голос в песне, сводить треки без пауз и собирать миксы из музыки, похожей по звучанию.",
          },
          {
            id: "free",
            question: "Moodify бесплатный?",
            answer: "Да. Музыкальный плеер бесплатный на Mac, Android и в браузере, подписки нет.",
          },
          {
            id: "account",
            question: "Нужен ли аккаунт?",
            answer:
              "Чтобы слушать, не нужен. Он понадобится, чтобы выключать голос, скачивать музыку, собирать медиатеку и получать свои миксы.",
          },
          {
            id: "similar",
            question: "Как Moodify находит похожую музыку?",
            answer:
              "Он анализирует звучание записей и сравнивает их между собой. Миксы и рекомендации собираются из того, что звучит близко к песням, которые ты слушаешь.",
          },
          {
            id: "missing-album",
            question: "Что делать, если альбома нет?",
            answer: "Войди, выбери «Добавить альбом» и вставь ссылку на него. Обычно он появляется за несколько минут.",
          },
        ],
      },
      {
        id: "sound",
        title: "Музыка и звук",
        list: [
          {
            id: "vocals",
            question: "Как убрать голос из песни?",
            answer:
              "Включи песню и выключи голос: вокал исчезнет, останется минусовка. В первый раз треку может понадобиться немного времени на подготовку. Это работает с песнями в Moodify, свой файл загрузить нельзя.",
          },
          {
            id: "karaoke",
            question: "Можно петь караоке?",
            answer:
              "Да. Выключи голос и открой текст: в песнях с синхронизированным текстом строки идут вместе с музыкой.",
          },
          {
            id: "automix",
            question: "Что такое AutoMix?",
            answer:
              "AutoMix сводит песни, как диджей: совмещает темп, ритм и бас в конце одного трека и начале следующего. Если треки не сочетаются, включается кроссфейд. AutoMix есть в приложениях для Mac и Android.",
          },
          {
            id: "offline",
            question: "Можно слушать музыку без интернета?",
            answer: "Да. Скачай альбом или плейлист, и он будет играть офлайн.",
          },
          {
            id: "equalizer",
            question: "Есть ли эквалайзер?",
            answer:
              "Да. В настройках есть эквалайзер, реверберация, скорость воспроизведения и выравнивание громкости.",
          },
        ],
      },
      {
        id: "apps",
        title: "Приложения и устройства",
        list: [
          {
            id: "windows-iphone",
            question: "Есть приложение для Windows или iPhone?",
            answer:
              "Пока нет. На Windows, Linux, iPhone и Mac с процессором Intel Moodify работает в браузере, и его можно добавить на экран «Домой» или рабочий стол как приложение.",
          },
          {
            id: "mac-blocked",
            question: "Почему macOS блокирует первый запуск?",
            answer:
              "Moodify установлен не из App Store, поэтому macOS один раз просит подтверждение. Закрой предупреждение, открой «Системные настройки», затем «Конфиденциальность и безопасность», прокрути вниз и нажми «Всё равно открыть» рядом с Moodify.",
          },
          {
            id: "apk",
            question: "Как установить APK на Android?",
            answer:
              "Открой скачанный файл и нажми «Установить». Если Android спросит, разреши браузеру устанавливать приложения.",
          },
          {
            id: "updates",
            question: "Как обновляется Moodify?",
            answer:
              "Приложение для Mac обновляется само. Приложение для Android скажет о новой версии и скачает её. В браузере версия всегда последняя.",
          },
          {
            id: "devices",
            question: "Можно перенести песню с телефона на компьютер?",
            answer:
              "Да. Открой Moodify на обоих устройствах с одним аккаунтом и выбери нужное в списке. Песня продолжится с того же места.",
          },
        ],
      },
      {
        id: "friends",
        title: "Друзья и приватность",
        list: [
          {
            id: "friends-activity",
            question: "Можно видеть, что слушают друзья?",
            answer:
              "Да. Подпишитесь друг на друга, и вы увидите песни друг друга. Ещё есть чат, куда можно отправлять треки, альбомы и плейлисты.",
          },
          {
            id: "anonymous",
            question: "Можно скрыть, что я слушаю?",
            answer:
              "Да. Включи анонимный режим в настройках: друзья не увидят твою активность, а песни не попадут в историю.",
          },
          {
            id: "discord",
            question: "Можно показывать музыку в Discord?",
            answer:
              "Да. Подключи Discord в настройках, и в профиле будет видна песня, которую ты слушаешь, на каком бы устройстве она ни играла.",
          },
          {
            id: "delete-account",
            question: "Как удалить аккаунт?",
            answer:
              "Выбери «Удалить аккаунт» в настройках. Профиль, плейлисты, медиатека и сообщения удалятся навсегда.",
          },
        ],
      },
    ],
  },
  uk: {
    title: "Питання про Moodify: мінусовки, караоке, музика без інтернету",
    description:
      "Як прибрати голос із пісні, співати караоке, слухати музику без інтернету й установити Moodify на Mac, Android, iPhone та Windows. Відповіді про безкоштовний музичний плеєр.",
    heading: "Питання",
    lead: "Як працює безкоштовний музичний плеєр Moodify і що робити, якщо щось не працює.",
    all: "Усі питання",
    groups: [
      {
        id: "start",
        title: "З чого почати",
        list: [
          {
            id: "what",
            question: "Що таке Moodify (Мудіфай)?",
            answer:
              "Мудіфай — це безкоштовний музичний плеєр із власним каталогом пісень для Mac, Android і браузера. Він уміє вимикати голос у пісні, зводити треки без пауз і збирати мікси з музики, схожої за звучанням.",
          },
          {
            id: "free",
            question: "Moodify безкоштовний?",
            answer: "Так. Музичний плеєр безкоштовний на Mac, Android і в браузері, підписки немає.",
          },
          {
            id: "account",
            question: "Чи потрібен акаунт?",
            answer:
              "Щоб слухати, не потрібен. Він знадобиться, щоб вимикати голос, завантажувати музику, збирати медіатеку й отримувати свої мікси.",
          },
          {
            id: "similar",
            question: "Як Moodify знаходить схожу музику?",
            answer:
              "Він аналізує звучання записів і порівнює їх між собою. Мікси й рекомендації складаються з того, що звучить близько до пісень, які ти слухаєш.",
          },
          {
            id: "missing-album",
            question: "Що робити, якщо альбому немає?",
            answer: "Увійди, вибери «Додати альбом» і встав посилання на нього. Зазвичай він з'являється за кілька хвилин.",
          },
        ],
      },
      {
        id: "sound",
        title: "Музика і звук",
        list: [
          {
            id: "vocals",
            question: "Як прибрати голос із пісні?",
            answer:
              "Увімкни пісню та вимкни голос: вокал зникне, залишиться мінусовка. Уперше треку може знадобитися трохи часу на підготовку. Це працює з піснями в Moodify, свій файл завантажити не можна.",
          },
          {
            id: "karaoke",
            question: "Чи можна співати караоке?",
            answer: "Так. Вимкни голос і відкрий текст: у піснях із синхронізованим текстом рядки йдуть разом із музикою.",
          },
          {
            id: "automix",
            question: "Що таке AutoMix?",
            answer:
              "AutoMix зводить пісні, як діджей: поєднує темп, ритм і бас наприкінці одного треку та на початку наступного. Якщо треки не поєднуються, вмикається кросфейд. AutoMix є в застосунках для Mac і Android.",
          },
          {
            id: "offline",
            question: "Чи можна слухати музику без інтернету?",
            answer: "Так. Завантаж альбом або плейлист, і він гратиме офлайн.",
          },
          {
            id: "equalizer",
            question: "Чи є еквалайзер?",
            answer: "Так. У налаштуваннях є еквалайзер, реверберація, швидкість відтворення та вирівнювання гучності.",
          },
        ],
      },
      {
        id: "apps",
        title: "Застосунки та пристрої",
        list: [
          {
            id: "windows-iphone",
            question: "Чи є застосунок для Windows або iPhone?",
            answer:
              "Поки що немає. На Windows, Linux, iPhone і Mac із процесором Intel Moodify працює в браузері, і його можна додати на початковий екран або робочий стіл як застосунок.",
          },
          {
            id: "mac-blocked",
            question: "Чому macOS блокує перший запуск?",
            answer:
              "Moodify встановлено не з App Store, тому macOS один раз просить підтвердження. Закрий попередження, відкрий «Системні параметри», потім «Приватність і безпека», прокрути вниз і натисни «Усе одно відкрити» поруч із Moodify.",
          },
          {
            id: "apk",
            question: "Як установити APK на Android?",
            answer:
              "Відкрий завантажений файл і натисни «Установити». Якщо Android запитає, дозволь браузеру встановлювати застосунки.",
          },
          {
            id: "updates",
            question: "Як оновлюється Moodify?",
            answer:
              "Застосунок для Mac оновлюється сам. Застосунок для Android скаже про нову версію і завантажить її. У браузері версія завжди остання.",
          },
          {
            id: "devices",
            question: "Чи можна перенести пісню з телефона на комп'ютер?",
            answer:
              "Так. Відкрий Moodify на обох пристроях з одним акаунтом і вибери потрібний у списку. Пісня продовжиться з того самого місця.",
          },
        ],
      },
      {
        id: "friends",
        title: "Друзі та приватність",
        list: [
          {
            id: "friends-activity",
            question: "Чи можна бачити, що слухають друзі?",
            answer:
              "Так. Підпишіться одне на одного, і ви побачите пісні одне одного. Ще є чат, куди можна надсилати треки, альбоми й плейлисти.",
          },
          {
            id: "anonymous",
            question: "Чи можна приховати, що я слухаю?",
            answer:
              "Так. Увімкни анонімний режим у налаштуваннях: друзі не побачать твою активність, а пісні не потраплять до історії.",
          },
          {
            id: "discord",
            question: "Чи можна показувати музику в Discord?",
            answer:
              "Так. Під'єднай Discord у налаштуваннях, і в профілі буде видно пісню, яку ти слухаєш, на якому б пристрої вона не грала.",
          },
          {
            id: "delete-account",
            question: "Як видалити акаунт?",
            answer:
              "Вибери «Видалити акаунт» у налаштуваннях. Профіль, плейлисти, медіатека й повідомлення видаляться назавжди.",
          },
        ],
      },
    ],
  },
};
