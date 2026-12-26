import type { Metadata, Viewport } from "next";
import { Sofia_Sans, Sofia_Sans_Extra_Condensed } from "next/font/google";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PLAYER, SITE } from "@/lib/site";
import { LANGS, langPath, TEXTS, type Lang } from "@/lib/texts";
import "../globals.css";

const body = Sofia_Sans({ subsets: ["latin", "cyrillic"], variable: "--font-body" });
const display = Sofia_Sans_Extra_Condensed({
  subsets: ["latin", "cyrillic"],
  weight: "800",
  variable: "--font-display",
});
const title = "Moodify Music";

type Params = { params: Promise<{ lang?: string[] }> };

export const dynamicParams = false;
export const generateStaticParams = () => [{ lang: [] }, { lang: ["ru"] }, { lang: ["uk"] }];

async function langOf(params: Params["params"]): Promise<Lang> {
  const lang = (await params).lang?.[0] ?? "en";
  if (!LANGS.includes(lang as Lang)) notFound();
  return lang as Lang;
}

export const viewport: Viewport = { themeColor: "#7b39ec" };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const lang = await langOf(params);
  const { description } = TEXTS[lang];
  return {
    metadataBase: new URL(SITE),
    title,
    description,
    alternates: {
      canonical: langPath(lang),
      languages: { ...Object.fromEntries(LANGS.map((l) => [l, langPath(l)])), "x-default": "/" },
    },
    icons: { icon: "/icon.svg", apple: "/Moodify.png" },
    openGraph: { type: "website", siteName: title, title, description, url: langPath(lang), images: "/social.png" },
    twitter: { card: "summary_large_image", title, description, images: "/social.png" },
  };
}

/**
 * Before anything is painted. An installed web app from the time the player was
 * on this domain starts here: on to the player. A first visit to the English
 * page goes to the page in the browser's language, if there is one.
 */
const BEFORE_PAINT = `(function () {
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) return location.replace("${PLAYER}/");
  try {
    if (location.pathname !== "/" || localStorage.getItem("landing-language")) return;
    var lang = (navigator.language || "").slice(0, 2);
    if (lang === "ru" || lang === "uk") location.replace("/" + lang + "/" + location.hash);
  } catch (e) {}
})()`;

export default async function RootLayout({ children, params }: Params & { children: ReactNode }) {
  const lang = await langOf(params);
  return (
    <html lang={lang} className={`${body.variable} ${display.variable}`}>
      <body>
        <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
        {children}
      </body>
    </html>
  );
}
