import { QUESTIONS } from "@/lib/questions";
import { PLAYER, releases, SITE } from "@/lib/site";
import { LANGS, pagePath, TEXTS, type Lang, type Page } from "@/lib/texts";

const ORGANIZATION = { "@id": `${SITE}/#organization` };
const APP = { "@id": `${SITE}/#app` };

/** How people write the name in Russian and Ukrainian. */
const SPELLINGS = ["Мудифай", "Мудіфай"];

const site = [
  {
    "@type": "Organization",
    ...ORGANIZATION,
    name: "Moodify Music",
    url: `${SITE}/`,
    logo: `${SITE}/Moodify.png`,
  },
  {
    "@type": "WebSite",
    "@id": `${SITE}/#website`,
    name: "Moodify Music",
    alternateName: ["Moodify", ...SPELLINGS],
    url: `${SITE}/`,
    inLanguage: LANGS,
    publisher: ORGANIZATION,
  },
];

function app(lang: Lang) {
  const t = TEXTS[lang];
  const { mac, windows, android, ios } = releases;
  return {
    "@type": "SoftwareApplication",
    ...APP,
    name: "Moodify",
    alternateName: SPELLINGS,
    description: t.description,
    url: SITE + pagePath(lang),
    inLanguage: lang,
    applicationCategory: "MultimediaApplication",
    applicationSubCategory: "Music streaming",
    operatingSystem: "macOS, Android, Windows, Linux, iOS",
    installUrl: PLAYER,
    downloadUrl: [mac?.url, windows?.url, android?.url, ios?.url].filter(Boolean),
    featureList: [t.mixes.title, t.automix.title, t.voice.title, ...t.also],
    image: `${SITE}/social.png`,
    offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
    publisher: ORGANIZATION,
  };
}

function faq(lang: Lang) {
  const { groups, heading } = QUESTIONS[lang];
  const url = SITE + pagePath(lang, "faq");
  return [
    {
      "@type": "FAQPage",
      "@id": `${url}#page`,
      url,
      inLanguage: lang,
      about: APP,
      mainEntity: groups
        .flatMap(({ list }) => list)
        .map(({ id, question, answer }) => ({
          "@type": "Question",
          url: `${url}#${id}`,
          name: question,
          acceptedAnswer: { "@type": "Answer", text: answer },
        })),
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Moodify", item: SITE + pagePath(lang) },
        { "@type": "ListItem", position: 2, name: heading, item: url },
      ],
    },
  ];
}

/** What search engines read about the page: https://schema.org. Only what the page itself says. */
export const schemaOf = (lang: Lang, page: Page) => ({
  "@context": "https://schema.org",
  "@graph": [...site, app(lang), ...(page === "faq" ? faq(lang) : [])],
});
