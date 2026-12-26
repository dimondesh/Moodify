import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site";
import { LANGS, languagesOf, PAGES, pagePath } from "@/lib/texts";

export const dynamic = "force-static";

const sitemap = (): MetadataRoute.Sitemap =>
  PAGES.flatMap((page) => {
    const languages = Object.fromEntries(Object.entries(languagesOf(page)).map(([lang, path]) => [lang, SITE + path]));
    return LANGS.map((lang) => ({ url: SITE + pagePath(lang, page), alternates: { languages } }));
  });
export default sitemap;
