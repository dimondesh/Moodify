import { firstQuestions, QUESTIONS } from "@/lib/questions";
import { pagePath, type Lang } from "@/lib/texts";

/** The most frequent ones, on the first page. */
export function Questions({ lang }: { lang: Lang }) {
  const { heading, all } = QUESTIONS[lang];
  return (
    <section className="questions" id="questions">
      <h2>{heading}</h2>
      <div>
        {firstQuestions(lang).map(({ id, question, answer }) => (
          <details key={id}>
            <summary>
              <h3>{question}</h3>
            </summary>
            <p>{answer}</p>
          </details>
        ))}
        <a className="button" href={pagePath(lang, "faq")}>
          {all}
        </a>
      </div>
    </section>
  );
}
