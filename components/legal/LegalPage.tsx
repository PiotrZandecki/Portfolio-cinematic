import Link from "next/link";
import type { Locale } from "@/content/portfolio";

type LegalKind = "privacy" | "cookies";

type LegalDocument = {
  title: string;
  kicker: string;
  intro: string;
  sections: readonly { title: string; paragraphs: readonly string[] }[];
  questions: string;
  notice: string;
};

const documents: Record<Locale, Record<LegalKind, LegalDocument>> = {
  en: {
    privacy: {
      title: "Privacy",
      kicker: "Legal / Privacy",
      intro: "This notice explains how the current Piotr Zandecki Portfolio handles information when you visit it or choose to make contact.",
      sections: [
        {
          title: "About this site",
          paragraphs: [
            "The Portfolio is operated by Piotr Zandecki to present professional frontend work and provide direct contact details.",
          ],
        },
        {
          title: "Email contact",
          paragraphs: [
            "The Portfolio has no contact form. Its email link opens your own mail application. If you send a message, the information you include is handled by the email services used by you and the recipient so the correspondence can be received and answered.",
          ],
        },
        {
          title: "Analytics and browser storage",
          paragraphs: [
            "The Portfolio does not use analytics, advertising, tracking pixels, fingerprinting, or behavioral profiling. It does not intentionally set cookies or store visitor data in localStorage or sessionStorage.",
          ],
        },
        {
          title: "Hosting",
          paragraphs: [
            "The hosting and network infrastructure that delivers the Portfolio may necessarily process technical request information, such as an IP address, request time, user agent, and requested URL, for delivery, reliability, and security. That infrastructure is operated separately from the Portfolio interface.",
          ],
        },
        {
          title: "External links",
          paragraphs: [
            "Links to project sites, GitHub, and the external CV lead to separate websites. Their operators control their own privacy practices. Following an external link leaves this Portfolio's control.",
          ],
        },
      ],
      questions: "For privacy questions, contact",
      notice: "This page factually describes the current Portfolio and is not professional legal advice.",
    },
    cookies: {
      title: "Cookies",
      kicker: "Legal / Cookies",
      intro: "This page describes the cookie and browser-storage behavior of the current Piotr Zandecki Portfolio.",
      sections: [
        {
          title: "Portfolio cookies",
          paragraphs: [
            "The Portfolio does not set cookies for analytics, advertising, personalization, or tracking. It does not require a cookie consent banner for its current functionality.",
          ],
        },
        {
          title: "Browser storage",
          paragraphs: [
            "The Portfolio does not intentionally store visitor data in localStorage or sessionStorage and does not use fingerprinting or similar tracking techniques.",
          ],
        },
        {
          title: "External websites",
          paragraphs: [
            "Project links, GitHub, and the external CV are separate websites. Those destinations may use cookies or other technologies under their own policies. Following a link leaves this Portfolio's control.",
          ],
        },
      ],
      questions: "For questions about this information, contact",
      notice: "This page factually describes the current Portfolio and is not professional legal advice.",
    },
  },
  pl: {
    privacy: {
      title: "Prywatność",
      kicker: "Informacje prawne / Prywatność",
      intro: "Niniejsza informacja wyjaśnia, jak aktualne Portfolio Piotra Zandeckiego traktuje informacje podczas wizyty w witrynie lub nawiązania kontaktu.",
      sections: [
        {
          title: "O witrynie",
          paragraphs: [
            "Portfolio jest prowadzone przez Piotra Zandeckiego w celu prezentacji projektów frontendowych i udostępnienia bezpośrednich danych kontaktowych.",
          ],
        },
        {
          title: "Kontakt e-mail",
          paragraphs: [
            "Portfolio nie zawiera formularza kontaktowego. Link e-mail otwiera aplikację pocztową użytkownika. Po wysłaniu wiadomości zawarte w niej informacje są obsługiwane przez usługi pocztowe nadawcy i odbiorcy, aby korespondencja mogła zostać odebrana i obsłużona.",
          ],
        },
        {
          title: "Analityka i pamięć przeglądarki",
          paragraphs: [
            "Portfolio nie korzysta z analityki, reklam, pikseli śledzących, fingerprintingu ani profilowania zachowań. Nie ustawia celowo plików cookies i nie zapisuje danych odwiedzających w localStorage ani sessionStorage.",
          ],
        },
        {
          title: "Hosting",
          paragraphs: [
            "Infrastruktura hostingowa i sieciowa dostarczająca Portfolio może z konieczności przetwarzać techniczne informacje o żądaniu, takie jak adres IP, czas żądania, identyfikator przeglądarki i żądany adres URL, w celu dostarczenia treści, zapewnienia niezawodności i bezpieczeństwa. Infrastruktura ta działa niezależnie od interfejsu Portfolio.",
          ],
        },
        {
          title: "Linki zewnętrzne",
          paragraphs: [
            "Linki do projektów, GitHub i zewnętrznego CV prowadzą do odrębnych witryn. Ich operatorzy odpowiadają za własne zasady prywatności. Przejście do zewnętrznego serwisu oznacza opuszczenie Portfolio.",
          ],
        },
      ],
      questions: "W sprawach dotyczących prywatności napisz na adres",
      notice: "Ta strona opisuje faktyczne działanie aktualnego Portfolio i nie stanowi profesjonalnej porady prawnej.",
    },
    cookies: {
      title: "Cookies",
      kicker: "Informacje prawne / Cookies",
      intro: "Ta strona opisuje sposób wykorzystywania plików cookies i pamięci przeglądarki przez aktualne Portfolio Piotra Zandeckiego.",
      sections: [
        {
          title: "Cookies w Portfolio",
          paragraphs: [
            "Portfolio nie ustawia plików cookies do analityki, reklam, personalizacji ani śledzenia. Jego aktualne funkcje nie wymagają banera zgody na pliki cookies.",
          ],
        },
        {
          title: "Pamięć przeglądarki",
          paragraphs: [
            "Portfolio nie zapisuje celowo danych odwiedzających w localStorage ani sessionStorage i nie korzysta z fingerprintingu ani podobnych technik śledzących.",
          ],
        },
        {
          title: "Witryny zewnętrzne",
          paragraphs: [
            "Linki do projektów, GitHub i zewnętrznego CV prowadzą do odrębnych witryn. Serwisy te mogą używać plików cookies lub innych technologii zgodnie z własnymi zasadami. Przejście do nich oznacza opuszczenie Portfolio.",
          ],
        },
      ],
      questions: "W sprawach dotyczących tej informacji napisz na adres",
      notice: "Ta strona opisuje faktyczne działanie aktualnego Portfolio i nie stanowi profesjonalnej porady prawnej.",
    },
  },
};

const navigation = {
  en: { home: "Back to Portfolio", language: "Polski", privacy: "Privacy", cookies: "Cookies", label: "Legal information" },
  pl: { home: "Wróć do Portfolio", language: "English", privacy: "Prywatność", cookies: "Cookies", label: "Informacje prawne" },
} as const;

export function LegalPage({ kind, locale }: { kind: LegalKind; locale: Locale }) {
  const document = documents[locale][kind];
  const nav = navigation[locale];
  const localizedBase = locale === "pl" ? "/pl" : "";
  const alternateBase = locale === "pl" ? "" : "/pl";

  return (
    <div className="legal-shell">
      <header className="legal-header">
        <Link href={localizedBase || "/"} aria-label={nav.home}>PZ.</Link>
        <Link href={`${alternateBase}/${kind}`} hrefLang={locale === "pl" ? "en" : "pl"}>{nav.language}</Link>
      </header>

      <main className="legal-main">
        <article className="legal-document" aria-labelledby="legal-title">
          <header className="legal-document__header">
            <p className="legal-kicker">{document.kicker}</p>
            <h1 id="legal-title">{document.title}</h1>
            <p className="legal-document__intro">{document.intro}</p>
          </header>

          <div className="legal-document__sections">
            {document.sections.map((section) => (
              <section className="legal-section" key={section.title}>
                <h2>{section.title}</h2>
                <div>{section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</div>
              </section>
            ))}
          </div>

          <p className="legal-contact">
            {document.questions} <a href="mailto:p.zandecki24@gmail.com">p.zandecki24@gmail.com</a>.
          </p>
          <p className="legal-notice">{document.notice}</p>
        </article>
      </main>

      <footer className="legal-footer">
        <span>© 2026 Piotr Zandecki</span>
        <nav aria-label={nav.label}>
          <Link href={`${localizedBase}/privacy`}>{nav.privacy}</Link>
          <Link href={`${localizedBase}/cookies`}>{nav.cookies}</Link>
        </nav>
      </footer>
    </div>
  );
}
