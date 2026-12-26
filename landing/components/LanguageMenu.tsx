"use client";

import { useEffect, useRef } from "react";
import { LANG_NAMES, LANGS, pagePath, type Lang, type Page } from "@/lib/texts";

interface Props {
  current: Lang;
  page: Page;
  label: string;
}

/** The current language, and behind it links to this page in all of them. */
export function LanguageMenu({ current, page, label }: Props) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const onPointer = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) menu.open = false;
    };
    const onFocus = (event: FocusEvent) => {
      if (!menu.contains(event.target as Node)) menu.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menu.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <details className="language-menu" ref={ref}>
      <summary aria-label={`${label}: ${LANG_NAMES[current]}`}>
        <svg viewBox="0 0 20 20" aria-hidden>
          <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM2 10h16M10 2c5 5 5 11 0 16-5-5-5-11 0-16Z" />
        </svg>
        {LANG_NAMES[current]}
      </summary>
      <nav aria-label={label}>
        {LANGS.map((lang) => (
          <a
            key={lang}
            href={pagePath(lang, page)}
            lang={lang}
            hrefLang={lang}
            aria-current={lang === current ? "page" : undefined}
            onClick={() => {
              // A choice made here is remembered and wins over the browser's language.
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
    </details>
  );
}
