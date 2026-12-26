import type { Metadata, Viewport } from "next";
import { Sofia_Sans, Sofia_Sans_Extra_Condensed } from "next/font/google";
import type { ReactNode } from "react";
import { PLAYER, SITE } from "@/lib/site";
import { QUESTIONS } from "@/lib/questions";
import { ALL_PATHS, LANG_LOCALES, LANGS, languagesOf, pagePath, readPath, TEXTS } from "@/lib/texts";
import "../globals.css";

const body = Sofia_Sans({ subsets: ["latin", "cyrillic"], variable: "--font-body" });
const display = Sofia_Sans_Extra_Condensed({
  subsets: ["latin", "cyrillic"],
  weight: "800",
  variable: "--font-display",
});
const siteName = "Moodify Music";

type Params = { params: Promise<{ lang?: string[] }> };

export const dynamicParams = false;
export const generateStaticParams = () => ALL_PATHS;

export const viewport: Viewport = { themeColor: "#7b39ec" };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { lang, page } = readPath((await params).lang);
  const { title, description } = page === "faq" ? QUESTIONS[lang] : TEXTS[lang];
  return {
    metadataBase: new URL(SITE),
    title,
    description,
    alternates: {
      canonical: pagePath(lang, page),
      languages: languagesOf(page),
    },
    icons: { icon: "/icon.svg", apple: "/Moodify.png" },
    robots: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    openGraph: {
      type: "website",
      siteName,
      title,
      description,
      url: pagePath(lang, page),
      locale: LANG_LOCALES[lang],
      alternateLocale: LANGS.filter((l) => l !== lang).map((l) => LANG_LOCALES[l]),
      images: { url: "/social.png", alt: title },
    },
    twitter: { card: "summary_large_image", title, description, images: "/social.png" },
  };
}

/**
 * Before anything is painted. An installed web app from the time the player was
 * on this domain starts here: on to the player. The English
 * page goes to the page in the language chosen here before, or else in the first
 * of the browser's languages that there is. No such language: stays in English.
 * The links between the languages lead where they say, so not from our own pages.
 */
const BEFORE_PAINT = `(function () {
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) return location.replace("${PLAYER}/");
  try {
    if (location.pathname !== "/" || document.referrer.indexOf(location.origin + "/") === 0) return;
    var saved = localStorage.getItem("landing-language");
    var wanted = saved ? [saved] : navigator.languages || [navigator.language];
    for (var i = 0; i < wanted.length; i++) {
      var lang = wanted[i].toLowerCase().split("-")[0];
      if (lang === "en") return;
      if (lang === "ru" || lang === "uk") {
        document.documentElement.style.visibility = "hidden";
        return location.replace("/" + lang + "/" + location.search + location.hash);
      }
    }
  } catch (e) {}
})()`;

export default async function RootLayout({ children, params }: Params & { children: ReactNode }) {
  const { lang } = readPath((await params).lang);
  return (
    <html lang={lang} className={`${body.variable} ${display.variable}`}>
      <body>
        <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
        {children}
      </body>
    </html>
  );
}
