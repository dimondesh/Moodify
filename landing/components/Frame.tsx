import { LanguageMenu } from "@/components/LanguageMenu";
import { BarDownload } from "@/components/PrimaryDownload";
import { QUESTIONS } from "@/lib/questions";
import { PLAYER, releases } from "@/lib/site";
import { pagePath, TEXTS, type Lang, type Page } from "@/lib/texts";

const Brand = ({ lang, logo, size }: { lang: Lang; logo: string; size: number }) => (
  <a className="brand" href={pagePath(lang)}>
    <img src={logo} alt="" width={size} height={size} />
    Moodify
  </a>
);

export function Header({ lang }: { lang: Lang }) {
  const t = TEXTS[lang];
  return (
    <header className="bar">
      <Brand lang={lang} logo="/logo.svg" size={44} />
      <div className="bar-links">
        <a className="bar-sign-in" href={`${PLAYER}/login`}>
          {t.signIn}
        </a>
        <BarDownload
          mac={releases.mac?.url}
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
      <Brand lang={lang} logo="/logo-solid.svg" size={36} />
      <a href={pagePath(lang, "faq")} aria-current={page === "faq" ? "page" : undefined}>
        {QUESTIONS[lang].heading}
      </a>
      <LanguageMenu current={lang} page={page} label={TEXTS[lang].language} />
    </footer>
  );
}
