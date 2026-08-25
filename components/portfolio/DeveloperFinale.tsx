import Link from "next/link";
import type { Locale, PortfolioCopy } from "@/content/portfolio";

const email = "p.zandecki24@gmail.com";
const githubUrl = "https://github.com/PiotrZandecki";
const cvUrls: Record<Locale, string> = {
  en: "https://cv.zandeckidev.pl/en",
  pl: "https://cv.zandeckidev.pl/pl",
};

type Props = {
  copy: PortfolioCopy["developer"];
  locale: Locale;
};

export function DeveloperFinale({ copy, locale }: Props) {
  const alternateHref = locale === "en" ? "/pl" : "/";
  const localizedBase = locale === "pl" ? "/pl" : "";
  const year = new Date().getFullYear();

  return (
    <section className="developer-finale" id="contact" aria-labelledby="developer-title">
      <div className="developer-finale__inner">
        <p className="developer-finale__mark" aria-hidden="true">PZ.</p>

        <header className="developer-finale__identity">
          <h2 id="developer-title">{copy.name}</h2>
          <p className="developer-finale__role">{copy.role}</p>
          <p className="developer-finale__positioning">{copy.positioning}</p>
        </header>

        <div className="developer-finale__contact">
          <p className="developer-finale__eyebrow">{copy.contactEyebrow}</p>
          <a
            className="developer-finale__email"
            href={"mailto:" + email}
            aria-label={copy.emailLabel + ": " + email}
          >
            {copy.emailLabel}
          </a>
          <nav className="developer-finale__secondary" aria-label={copy.professionalLinksLabel}>
            <a href={githubUrl} target="_blank" rel="noreferrer">
              {copy.githubLabel}
              <span className="visually-hidden"> ({copy.opensInNewTab})</span>
            </a>
            <a href={cvUrls[locale]} target="_blank" rel="noreferrer">
              {copy.cvLabel}
              <span className="visually-hidden"> ({copy.opensInNewTab})</span>
            </a>
          </nav>
        </div>

        <p className="developer-finale__context">{copy.context}</p>

        <footer className="developer-footer">
          <span>© {year} Piotr Zandecki</span>
          <nav aria-label={copy.footerLinksLabel}>
            <Link href={localizedBase + "/privacy"}>{copy.privacyLabel}</Link>
            <Link href={localizedBase + "/cookies"}>{copy.cookiesLabel}</Link>
            <Link href={alternateHref} hrefLang={locale === "en" ? "pl" : "en"}>{copy.localeLabel}</Link>
          </nav>
        </footer>
      </div>
    </section>
  );
}
