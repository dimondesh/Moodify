import { Footer, Header } from "@/components/Frame";
import { PrimaryDownload } from "@/components/PrimaryDownload";
import { QUESTIONS } from "@/lib/questions";
import { releases } from "@/lib/site";
import { pagePath, TEXTS, type Lang } from "@/lib/texts";

/** The border of the first page's scene, standing still: violet down to a sound wave. */
const EDGE = (() => {
  let path = "M0 0";
  for (let x = 0; x <= 1200; x += 6) {
    const at = x / 1200;
    const sound = Math.sin(at * 34) * 0.55 + Math.sin(at * 57) * 0.3 + Math.sin(at * 91) * 0.15;
    path += `L${x} ${(60 + Math.sin(Math.PI * at) ** 1.5 * sound * 58).toFixed(1)}`;
  }
  return `${path}L1200 0Z`;
})();

export function Faq({ lang }: { lang: Lang }) {
  const t = TEXTS[lang];
  const { heading, lead, groups } = QUESTIONS[lang];
  return (
    <>
      <div className="faq-top">
        <Header lang={lang} />
        <h1>{heading}</h1>
        <p>{lead}</p>
        <nav aria-label={heading}>
          {groups.map(({ id, title }) => (
            <a key={id} href={`#${id}`}>
              {title}
            </a>
          ))}
        </nav>
      </div>
      <svg className="faq-edge" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden>
        <path d={EDGE} />
      </svg>
      <main>
        {groups.map(({ id, title, list }) => (
          <section className="faq-group" id={id} key={id}>
            <h2>{title}</h2>
            <div>
              {list.map((item) => (
                <article id={item.id} key={item.id}>
                  <h3>{item.question}</h3>
                  <p>{item.answer}</p>
                </article>
              ))}
            </div>
          </section>
        ))}
        <section className="faq-end">
          <h2>{t.headline}</h2>
          <div className="actions">
            <PrimaryDownload
              mac={releases.mac?.url}
              windows={releases.windows?.url}
              android={releases.android?.url}
              all={`${pagePath(lang)}#download`}
              labels={{ mac: t.downloadMac, windows: t.downloadWindows, android: t.downloadAndroid, web: t.openBrowser, all: t.otherPlatforms }}
            />
          </div>
        </section>
      </main>
      <Footer lang={lang} page="faq" />
    </>
  );
}
