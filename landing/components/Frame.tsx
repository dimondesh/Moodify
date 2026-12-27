import { LanguageMenu } from "@/components/LanguageMenu";
import { BarDownload } from "@/components/PrimaryDownload";
import { QUESTIONS } from "@/lib/questions";
import { PLAYER, releases } from "@/lib/site";
import { pagePath, TEXTS, type Lang, type Page } from "@/lib/texts";

const Brand = ({ lang, size }: { lang: Lang; size: number }) => (
  <a className="brand" href={pagePath(lang)}>
    <img src="/logo.svg" alt="" width={size} height={size} />
    Moodify
  </a>
);

export function Header({ lang }: { lang: Lang }) {
  const t = TEXTS[lang];
  return (
    <header className="bar">
      <Brand lang={lang} size={44} />
      <div className="bar-links">
        <a className="bar-sign-in" href={`${PLAYER}/login`}>
          {t.signIn}
        </a>
        <BarDownload
          mac={releases.mac?.url}
          windows={releases.windows?.url}
          android={releases.android?.url}
          labels={{ download: t.download, web: t.openBrowser }}
        />
      </div>
    </header>
  );
}

export function Footer({ lang, page }: { lang: Lang; page: Page }) {
  return (
    <footer>
      <Brand lang={lang} size={36} />
      <a href={pagePath(lang, "faq")} aria-current={page === "faq" ? "page" : undefined}>
        {QUESTIONS[lang].heading}
      </a>
      <LanguageMenu current={lang} page={page} label={TEXTS[lang].language} />
    </footer>
  );
}
