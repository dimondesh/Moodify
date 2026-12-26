import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site";
import { LANGS, langPath } from "@/lib/texts";

export const dynamic = "force-static";

const sitemap = (): MetadataRoute.Sitemap => LANGS.map((lang) => ({ url: `${SITE}${langPath(lang)}` }));
export default sitemap;
