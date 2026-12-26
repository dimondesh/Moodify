"use client";

import { LANG_NAMES, LANGS, langPath, type Lang } from "@/lib/texts";

/** The same links in the header, behind the current language. */
export function LanguageMenu({ current, label }: { current: Lang; label: string }) {
  return (
    <details
      className="language-menu"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.currentTarget.open = false;
        e.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={`${label}: ${LANG_NAMES[current]}`}>{current.toUpperCase()}</summary>
      <LanguageLinks current={current} label={label} />
    </details>
  );
}

/** A choice made here stops the redirect by the browser's language. */
export function LanguageLinks({ current, label }: { current: Lang; label: string }) {
  return (
    <nav aria-label={label} className="languages">
      {LANGS.map((lang) => (
        <a
          key={lang}
          href={langPath(lang)}
          lang={lang}
          aria-current={lang === current ? "page" : undefined}
          onClick={() => {
            try {
              localStorage.setItem("landing-language", lang);
            } catch {
              // Goes by the browser's language next time.
            }
          }}
        >
          {LANG_NAMES[lang]}
        </a>
      ))}
    </nav>
  );
}
