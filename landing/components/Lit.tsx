"use client";

import { useEffect, useRef } from "react";

/** A line of words that light up one after another as they are scrolled through. */
export function Lit({ words }: { words: string[] }) {
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const line = ref.current;
    if (!line) return;
    const update = () => {
      const box = line.getBoundingClientRect();
      const way = (innerHeight * 0.85 - box.top) / (box.height + innerHeight * 0.3);
      [...line.children].forEach((word, i) => word.classList.toggle("on", way > (i + 0.5) / words.length));
    };
    update();
    addEventListener("scroll", update, { passive: true });
    return () => removeEventListener("scroll", update);
  }, [words.length]);

  return (
    <p className="lit" ref={ref}>
      {words.map((word, i) => (
        <span key={word}>
          {word}
          {i < words.length - 1 ? ", " : "."}
        </span>
      ))}
    </p>
  );
}
